import { addDays } from './madrid-day.js';

const WEEKS = 8;
const RAINY_FROM = 60;
const RAIN_PERCENT = 85;
const MATCH_PERCENT = 130;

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

export type ForecastItem = Omit<DaySales, 'day'>;

/** The days a forecast learns from: the same weekday of the 8 weeks before. */
export const forecastDays = (day: string): string[] =>
  Array.from({ length: WEEKS }, (_, week) => addDays(day, -7 * (week + 1)));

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
  const daysWithSales = new Set(relevant.map((sale) => sale.day)).size;
  const rain = weather !== null && weather.rain_probability >= RAINY_FROM ? RAIN_PERCENT : 100;
  const match = hasMatch ? MATCH_PERCENT : 100;

  const totals = new Map<string, ForecastItem>();
  for (const { variant_id, name, qty } of relevant) {
    totals.set(variant_id, { variant_id, name, qty: (totals.get(variant_id)?.qty ?? 0) + qty });
  }
  return [...totals.values()]
    .map((item) => ({ ...item, qty: Math.ceil((item.qty * rain * match) / (daysWithSales * 10_000)) }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'es'));
}
