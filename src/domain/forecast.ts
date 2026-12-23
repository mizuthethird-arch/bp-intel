import { addDays } from './madrid-day.js';

const WEEKS = 8;
const RAINY_FROM = 60;
const RAIN_PERCENT = 85;
const MATCH_PERCENT = 130;
const BUSY_DAY = 0.9;

export interface Weather {
  rain_probability: number;
  temp_min_c: number;
  temp_max_c: number;
}

export interface DaySales {
  day: string;
  variant_id: string;
  name: string;
  qty: number;
}

export interface ForecastItem {
  variant_id: string;
  name: string;
  qty: number;
  /** The portions of a busy day: the 90th percentile of the same weekday. */
  high_qty: number;
}

export interface ForecastDay {
  day: string;
  qty: number;
  weather: Weather | null;
  matches: string[];
}

/** The days a forecast learns from: the same weekday of the 8 weeks before. */
export const forecastDays = (day: string): string[] =>
  Array.from({ length: WEEKS }, (_, week) => addDays(day, -7 * (week + 1)));

/** The value under which nine of ten quantities stay, read between the two nearest ones. */
function busyDay(quantities: number[]): number {
  const sorted = quantities.toSorted((a, b) => a - b);
  const position = (sorted.length - 1) * BUSY_DAY;
  const below = Number(sorted[Math.floor(position)]);
  const above = Number(sorted[Math.ceil(position)]);
  return below + (above - below) * (position - Math.floor(position));
}

/**
 * The units of each dish to prepare: the average of the weekday over the weeks with sales,
 * 15% less with rain and 30% more with a followed match, rounded up. The most needed first.
 */
export function forecastItems(
  day: string,
  sales: DaySales[],
  weather: Weather | null,
  hasMatch: boolean,
): ForecastItem[] {
  const sameWeekday = new Set(forecastDays(day));
  const relevant = sales.filter((sale) => sameWeekday.has(sale.day) && sale.qty > 0);
  const days = [...new Set(relevant.map((sale) => sale.day))];
  const rain = weather !== null && weather.rain_probability >= RAINY_FROM ? RAIN_PERCENT : 100;
  const match = hasMatch ? MATCH_PERCENT : 100;
  const adjusted = (qty: number, divisor: number) => Math.ceil((qty * rain * match) / (divisor * 10_000));

  const names = new Map(relevant.map((sale) => [sale.variant_id, sale.name]));
  return [...names]
    .map(([variant_id, name]) => {
      const byDay = days.map((date) =>
        relevant
          .filter((sale) => sale.day === date && sale.variant_id === variant_id)
          .reduce((total, sale) => total + sale.qty, 0),
      );
      const total = byDay.reduce((sum, qty) => sum + qty, 0);
      const qty = adjusted(total, days.length);
      return { variant_id, name, qty, high_qty: Math.max(qty, adjusted(busyDay(byDay), 1)) };
    })
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'es'));
}
