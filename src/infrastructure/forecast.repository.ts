import type { DbPool } from '@barpraza/service-kit';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import type { ForecastDay, ForecastItem, Weather } from '../domain/forecast.js';
import type { WeatherDay } from '../ports/providers.js';

export async function saveWeather(pool: DbPool, venueId: string, days: WeatherDay[], fetchedAt: Date): Promise<void> {
  for (const day of days) {
    await pool.query(
      `REPLACE INTO weather_snapshots (venue_id, day, rain_probability, temp_min_c, temp_max_c, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [venueId, day.day, day.rain_probability, day.temp_min_c, day.temp_max_c, fetchedAt],
    );
  }
}

/** The weather by day of the days that were fetched after the given instant. */
export async function readWeather(
  pool: DbPool,
  venueId: string,
  days: string[],
  fetchedAfter: Date,
): Promise<Map<string, Weather>> {
  const [rows] = await pool.query<(RowDataPacket & Weather & { day: string })[]>(
    `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, rain_probability, temp_min_c, temp_max_c FROM weather_snapshots
      WHERE venue_id = ? AND day IN (?) AND fetched_at > ?`,
    [venueId, days, fetchedAfter],
  );
  return new Map(
    rows.map(({ day, rain_probability, temp_min_c, temp_max_c }) => [
      day,
      { rain_probability, temp_min_c, temp_max_c },
    ]),
  );
}

export interface FixtureSettings {
  competition: string | null;
  draft_events: boolean;
}

export async function readFixtureSettings(db: DbPool | PoolConnection, venueId: string): Promise<FixtureSettings> {
  const [rows] = await db.query<(RowDataPacket & { competition: string | null; draft_events: number })[]>(
    'SELECT competition, draft_events FROM fixture_settings WHERE venue_id = ?',
    [venueId],
  );
  return { competition: rows[0]?.competition ?? null, draft_events: rows[0]?.draft_events !== 0 };
}

export async function saveFixtureSettings(
  tx: PoolConnection,
  venueId: string,
  { competition, draft_events }: FixtureSettings,
): Promise<void> {
  await tx.query('REPLACE INTO fixture_settings (venue_id, competition, draft_events) VALUES (?, ?, ?)', [
    venueId,
    competition,
    draft_events,
  ]);
}

export async function listTeams(db: DbPool | PoolConnection, venueId: string): Promise<string[]> {
  const [rows] = await db.query<(RowDataPacket & { team: string })[]>(
    'SELECT team FROM fixture_feeds WHERE venue_id = ? ORDER BY team',
    [venueId],
  );
  return rows.map((row) => row.team);
}

export async function replaceTeams(tx: PoolConnection, venueId: string, teams: string[]): Promise<void> {
  await tx.query('DELETE FROM fixture_feeds WHERE venue_id = ?', [venueId]);
  for (const team of teams) {
    await tx.query('INSERT IGNORE INTO fixture_feeds (venue_id, team) VALUES (?, ?)', [venueId, team]);
  }
}

export interface StoredForecast {
  day: string;
  weather: Weather | null;
  matches: string[];
  items: ForecastItem[];
  week: ForecastDay[];
}

export async function saveForecast(
  tx: PoolConnection,
  venueId: string,
  forecast: StoredForecast,
  at: Date,
): Promise<void> {
  await tx.query(
    'REPLACE INTO demand_forecasts (venue_id, day, weather, matches, items, week, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      venueId,
      forecast.day,
      forecast.weather && JSON.stringify(forecast.weather),
      JSON.stringify(forecast.matches),
      JSON.stringify(forecast.items),
      JSON.stringify(forecast.week),
      at,
    ],
  );
}

/** The forecast of a day, or null. One stored before the week existed counts as none. */
export async function findForecast(
  pool: DbPool,
  venueId: string,
  day: string,
): Promise<{ items: ForecastItem[]; week: ForecastDay[]; created_at: Date } | null> {
  const [rows] = await pool.query<(RowDataPacket & { items: ForecastItem[]; week: ForecastDay[]; created_at: Date })[]>(
    'SELECT items, week, created_at FROM demand_forecasts WHERE venue_id = ? AND day = ? AND week IS NOT NULL',
    [venueId, day],
  );
  return rows[0] ?? null;
}
