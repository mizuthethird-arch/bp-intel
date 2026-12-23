import type { DbPool } from '@barpraza/service-kit';
import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import type { ForecastItem, Weather } from '../domain/forecast.js';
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

/** The weather of a day when it was fetched after the given instant, or null. */
export async function findWeather(
  pool: DbPool,
  venueId: string,
  day: string,
  fetchedAfter: Date,
): Promise<Weather | null> {
  const [rows] = await pool.query<(RowDataPacket & Weather)[]>(
    `SELECT rain_probability, temp_min_c, temp_max_c FROM weather_snapshots
      WHERE venue_id = ? AND day = ? AND fetched_at > ?`,
    [venueId, day, fetchedAfter],
  );
  const row = rows[0];
  if (!row) return null;
  return { rain_probability: row.rain_probability, temp_min_c: row.temp_min_c, temp_max_c: row.temp_max_c };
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
}

export async function saveForecast(
  tx: PoolConnection,
  venueId: string,
  forecast: StoredForecast,
  at: Date,
): Promise<void> {
  await tx.query(
    'REPLACE INTO demand_forecasts (venue_id, day, weather, matches, items, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [
      venueId,
      forecast.day,
      forecast.weather && JSON.stringify(forecast.weather),
      JSON.stringify(forecast.matches),
      JSON.stringify(forecast.items),
      at,
    ],
  );
}
