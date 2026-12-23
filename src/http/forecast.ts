import type { Express } from 'express';
import { z } from 'zod';
import type { ForecastService } from '../application/forecast.service.js';
import { ServiceUnavailable } from '../infrastructure/internal-api.js';
import type { IsEnabled } from '../infrastructure/platform-clients.js';
import { actorOf } from './actor.js';
import { readBody, refuse } from './body.js';
import { requireCsrf, type CsrfOptions } from './csrf.js';
import { refuseCookies, requireFlag, type Auth } from './guards.js';

const FLAG = 'intel.forecast';
const teamsSchema = z.strictObject({ teams: z.array(z.string().trim().min(2).max(60)).max(20) });

export interface ForecastRouteDeps {
  forecast: ForecastService;
  auth: Auth;
  csrf: CsrfOptions;
  staffCookie: string;
  isEnabled: IsEnabled;
}

/** Registers the followed teams (content.manage) and the nightly jobs (service token with jobs.run). */
export function registerForecastRoutes(app: Express, deps: ForecastRouteDeps): void {
  const { forecast, auth, staffCookie } = deps;
  const manager = auth.requireStaff('content.manage');
  const job = [refuseCookies, auth.requireService('jobs.run')];

  app.get('/api/v1/fixture-feeds', manager, async (_req, res) => {
    res.json({ teams: await forecast.teams() });
  });

  app.put('/api/v1/fixture-feeds', manager, requireCsrf(deps.csrf), async (req, res) => {
    const body = readBody(req, res, teamsSchema, 'teams is a list of up to 20 names of 2 to 60 characters');
    if (body === null) return;
    res.json({ teams: await forecast.followTeams(actorOf(req, res, staffCookie), body.teams) });
  });

  app.post('/internal/jobs/weather-sync', ...job, async (_req, res) => {
    res.json(await forecast.syncWeather());
  });

  app.post('/internal/jobs/forecast', ...job, requireFlag(deps.isEnabled, FLAG), async (_req, res) => {
    try {
      res.json(await forecast.forecastTomorrow());
    } catch (error) {
      if (!(error instanceof ServiceUnavailable)) throw error;
      refuse(res, 502, 'sales_unavailable', 'The sales cannot be read now');
    }
  });
}
