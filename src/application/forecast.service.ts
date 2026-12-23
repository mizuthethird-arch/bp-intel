import { withTransaction, type DbPool } from '@barpraza/service-kit';
import type { Logger } from 'pino';
import { forecastDays, forecastItems, type DaySales } from '../domain/forecast.js';
import { addDays, madridDay } from '../domain/madrid-day.js';
import type { EventDraft } from '../infrastructure/platform-clients.js';
import {
  findWeather,
  listTeams,
  replaceTeams,
  saveForecast,
  saveWeather,
} from '../infrastructure/forecast.repository.js';
import type { FixturesProvider, Match, WeatherProvider } from '../ports/providers.js';
import { audit, outboxOf, type Actor } from './actor.js';

const WEATHER_FRESH_MS = 36 * 60 * 60 * 1000;

export interface ForecastDeps {
  pool: DbPool;
  logger: Logger;
  venueId: string;
  weather: WeatherProvider;
  fixtures: FixturesProvider;
  readSales: (from: string, to: string) => Promise<DaySales[]>;
  draftEvent: (draft: EventDraft) => Promise<boolean>;
  now: () => Date;
}

const titleOf = (match: Match): string => `${match.home} - ${match.away}`;
const sameTeam = (a: string, b: string): boolean => a.localeCompare(b, 'es', { sensitivity: 'base' }) === 0;

/** The followed teams, the weather and the demand forecast of the next day. */
export function createForecastService(deps: ForecastDeps) {
  const { pool, logger, venueId, now } = deps;

  /** The coming matches of the followed teams, or null when the provider fails. */
  async function followedMatches(): Promise<Match[] | null> {
    const teams = await listTeams(pool, venueId);
    if (teams.length === 0) return [];
    try {
      const matches = await deps.fixtures.matches();
      return matches.filter(
        (match) =>
          Date.parse(match.kickoff) > now().getTime() &&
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

  return {
    teams: (): Promise<string[]> => listTeams(pool, venueId),

    async followTeams(actor: Actor, teams: string[]): Promise<string[]> {
      return withTransaction(pool, async (tx) => {
        await replaceTeams(tx, venueId, teams);
        await audit(tx, actor, {
          action: 'intel.teams_followed',
          entity: 'fixture_feed',
          entityId: venueId,
          data: { teams: teams.join(', ').slice(0, 500) },
        });
        return listTeams(tx, venueId);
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

    async forecastTomorrow() {
      const day = addDays(madridDay(now()), 1);
      const days = forecastDays(day);
      const sales = await deps.readSales(String(days.at(-1)), String(days[0]));
      const weather = await findWeather(pool, venueId, day, new Date(now().getTime() - WEATHER_FRESH_MS));
      const matches = await followedMatches();
      const ofTheDay = (matches ?? []).filter((match) => madridDay(new Date(match.kickoff)) === day).map(titleOf);
      const forecast = {
        day,
        weather,
        matches: ofTheDay,
        items: forecastItems(day, sales, weather, ofTheDay.length > 0),
      };
      await withTransaction(pool, async (tx) => {
        await saveForecast(tx, venueId, forecast, now());
        await outboxOf(venueId).enqueue(tx, 'forecast.updated', forecast);
      });
      return {
        job: 'forecast',
        day,
        items: forecast.items.length,
        weather_used: weather !== null,
        matches: await draftMatches(matches ?? []),
        fixtures: matches === null ? 'unavailable' : 'ok',
      };
    },
  };
}

export type ForecastService = ReturnType<typeof createForecastService>;
