import { withTransaction, type DbPool } from '@barpraza/service-kit';
import type { Logger } from 'pino';
import { forecastItems, type DaySales, type ForecastDay } from '../domain/forecast.js';
import { addDays, businessDay, madridDay, weekOf } from '../domain/madrid-day.js';
import { withStock, type PrepItem, type Stock } from '../domain/prep-stock.js';
import type { EventDraft } from '../infrastructure/platform-clients.js';
import {
  findForecast,
  listTeams,
  readFixtureSettings,
  readWeather,
  replaceTeams,
  saveFixtureSettings,
  saveForecast,
  saveWeather,
  type FixtureSettings,
} from '../infrastructure/forecast.repository.js';
import type { FixturesProvider, Match, WeatherProvider } from '../ports/providers.js';
import { audit, outboxOf, type Actor } from './actor.js';

const LEARNED_DAYS = 56;
const WEATHER_FRESH_MS = 36 * 60 * 60 * 1000;

export interface ForecastDeps {
  pool: DbPool;
  logger: Logger;
  venueId: string;
  weather: WeatherProvider;
  fixtures: FixturesProvider;
  readSales: (from: string, to: string) => Promise<DaySales[]>;
  readStock: () => Promise<Stock>;
  draftEvent: (draft: EventDraft) => Promise<boolean>;
  now: () => Date;
}

export type FollowedTeams = FixtureSettings & { teams: string[] };

export interface ForecastView {
  generated_at: string | null;
  week: ForecastDay[];
  day: string;
  items: PrepItem[];
}

const titleOf = (match: Match): string => `${match.home} - ${match.away}`;
const sameTeam = (a: string, b: string): boolean => a.localeCompare(b, 'es', { sensitivity: 'base' }) === 0;

/** The followed teams, the weather and the demand forecast of the next day. */
export function createForecastService(deps: ForecastDeps) {
  const { pool, logger, venueId, now } = deps;

  /** The coming matches of the followed teams, or null when the provider fails. */
  async function followedMatches(competition: string | null): Promise<Match[] | null> {
    const teams = await listTeams(pool, venueId);
    if (teams.length === 0) return [];
    try {
      const matches = await deps.fixtures.matches();
      return matches.filter(
        (match) =>
          Date.parse(match.kickoff) > now().getTime() &&
          (competition === null || match.competition === competition) &&
          teams.some((team) => sameTeam(team, match.home) || sameTeam(team, match.away)),
      );
    } catch (error) {
      logger.warn({ err: error }, 'fixtures provider failed');
      return null;
    }
  }

  /** Drafts each match in the agenda. One that fails is tried again by the next run. */
  async function draftMatches(matches: Match[]): Promise<number> {
    let created = 0;
    for (const match of matches) {
      try {
        const isNew = await deps.draftEvent({
          source_ref: `fixture:${match.id}`,
          title: titleOf(match),
          category: 'football',
          description: match.competition,
          starts_at: new Date(match.kickoff).toISOString(),
        });
        if (isNew) created += 1;
      } catch (error) {
        logger.warn({ err: error, match: match.id }, 'match was not drafted in the agenda');
      }
    }
    return created;
  }

  const stockNow = (): Promise<Stock | null> =>
    deps.readStock().catch((error: unknown) => {
      logger.warn({ err: error }, 'the stock cannot be read');
      return null;
    });

  return {
    async teams(): Promise<FollowedTeams> {
      return { teams: await listTeams(pool, venueId), ...(await readFixtureSettings(pool, venueId)) };
    },

    async followTeams(actor: Actor, { teams, ...settings }: FollowedTeams): Promise<FollowedTeams> {
      return withTransaction(pool, async (tx) => {
        await replaceTeams(tx, venueId, teams);
        await saveFixtureSettings(tx, venueId, settings);
        await audit(tx, actor, {
          action: 'intel.teams_followed',
          entity: 'fixture_feed',
          entityId: venueId,
          data: { teams: teams.join(', ').slice(0, 500) },
        });
        return { teams: await listTeams(tx, venueId), ...settings };
      });
    },

    async syncWeather() {
      try {
        const days = await deps.weather.forecast();
        await saveWeather(pool, venueId, days, now());
        return { job: 'weather-sync', status: 'ok', days: days.length };
      } catch (error) {
        logger.warn({ err: error }, 'weather provider failed');
        return { job: 'weather-sync', status: 'unavailable', days: 0 };
      }
    },

    /** The stored forecast of tomorrow, compared with the stock of now. */
    async view(): Promise<ForecastView> {
      const day = addDays(businessDay(now()), 1);
      const forecast = await findForecast(pool, venueId, day);
      if (!forecast) return { generated_at: null, week: [], day, items: [] };
      const stock = await stockNow();
      return {
        generated_at: forecast.created_at.toISOString(),
        week: forecast.week,
        day,
        items: forecast.items.map((item) => withStock(item, stock)),
      };
    },

    async forecastTomorrow() {
      const today = businessDay(now());
      const day = addDays(today, 1);
      const days = weekOf(day);
      const sales = await deps.readSales(addDays(String(days[0]), -LEARNED_DAYS), addDays(today, -1));
      const weatherByDay = await readWeather(pool, venueId, days, new Date(now().getTime() - WEATHER_FRESH_MS));
      const settings = await readFixtureSettings(pool, venueId);
      const matches = await followedMatches(settings.competition);
      const forecasts = days.map((date) => {
        const weather = weatherByDay.get(date) ?? null;
        const ofTheDay = (matches ?? []).filter((match) => madridDay(new Date(match.kickoff)) === date).map(titleOf);
        return {
          day: date,
          weather,
          matches: ofTheDay,
          items: forecastItems(date, sales, weather, ofTheDay.length > 0),
        };
      });
      const forecast = forecasts[days.indexOf(day)] as (typeof forecasts)[number];
      const week = forecasts.map(({ items, ...rest }) => ({
        ...rest,
        qty: items.reduce((total, item) => total + item.qty, 0),
      }));
      const { weather } = forecast;
      await withTransaction(pool, async (tx) => {
        await saveForecast(tx, venueId, { ...forecast, week }, now());
        await outboxOf(venueId).enqueue(tx, 'forecast.updated', {
          ...forecast,
          items: forecast.items.map(({ variant_id, name, qty }) => ({ variant_id, name, qty })),
        });
      });
      return {
        job: 'forecast',
        day,
        items: forecast.items.length,
        weather_used: weather !== null,
        matches: settings.draft_events ? await draftMatches(matches ?? []) : 0,
        fixtures: matches === null ? 'unavailable' : 'ok',
      };
    },
  };
}

export type ForecastService = ReturnType<typeof createForecastService>;
