import type { Express, Response } from 'express';
import { z } from 'zod';
import type { ForecastService } from '../application/forecast.service.js';
import { ServiceUnavailable } from '../infrastructure/internal-api.js';
import type { IsEnabled } from '../infrastructure/platform-clients.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import { requireCsrf, type CsrfOptions } from './csrf.js';
import { refuseCookies, requireFlag, type Auth } from './guards.js';

const FLAG = 'intel.forecast';
const COMPETITIONS = ['LaLiga EA Sports', 'LaLiga Hypermotion', 'Primera Federación'];
const teamsSchema = z.strictObject({
  teams: z.array(z.string().trim().min(2).max(60)).max(20),
  competition: z.enum(COMPETITIONS).nullable().default(null),
  draft_events: z.boolean().default(true),
});
const TEAMS_MESSAGE =
  'teams is a list of up to 20 names of 2 to 60 characters, competition is a known one or null, draft_events is a boolean';

export interface ForecastRouteDeps {
  forecast: ForecastService;
  auth: Auth;
  csrf: CsrfOptions;
  staffCookie: string;
  isEnabled: IsEnabled;
}

/** Registers the forecast (reports.view), the followed teams (content.manage) and the nightly jobs (service token with jobs.run). */
export function registerForecastRoutes(app: Express, deps: ForecastRouteDeps): void {
  const { forecast, auth, staffCookie } = deps;
  const manager = auth.requireStaff('content.manage');
  const viewer = auth.requireStaff('reports.view');
  const csrf = requireCsrf(deps.csrf);
  const isOn = requireFlag(deps.isEnabled, FLAG);
  const job = [refuseCookies, auth.requireService('jobs.run')];

  /** Makes the forecast of tomorrow, or answers 502 and null when the sales cannot be read. */
  const calculate = async (res: Response) => {
    try {
      return await forecast.forecastTomorrow();
    } catch (error) {
      if (!(error instanceof ServiceUnavailable)) throw error;
      refuse(res, 502, 'sales_unavailable', 'The sales cannot be read now');
      return null;
    }
  };

  app.get('/api/v1/forecast', viewer, async (_req, res) => {
    res.json(await forecast.view());
  });

  app.post('/api/v1/forecast/recalculate', viewer, csrf, isOn, async (_req, res) => {
    await forecast.syncWeather();
    if ((await calculate(res)) !== null) res.json(await forecast.view());
  });

  app.get('/api/v1/fixture-feeds', manager, async (_req, res) => {
    res.json(await forecast.teams());
  });

  app.put('/api/v1/fixture-feeds', manager, csrf, async (req, res) => {
    const body = readBody(req, res, teamsSchema, TEAMS_MESSAGE);
    if (body === null) return;
    res.json(await forecast.followTeams(actorOf(req, res, staffCookie), body));
  });

  app.post('/internal/jobs/weather-sync', ...job, async (_req, res) => {
    res.json(await forecast.syncWeather());
  });

  app.post('/internal/jobs/forecast', ...job, isOn, async (_req, res) => {
    const run = await calculate(res);
    if (run !== null) res.json(run);
  });
}
