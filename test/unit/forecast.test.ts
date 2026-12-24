import { describe, expect, it } from 'vitest';
import { forecastDays, forecastItems, type DaySales } from '../../src/domain/forecast.js';
import { addDays, businessDay, madridDay, weekOf } from '../../src/domain/madrid-day.js';

const SATURDAY = '2026-12-26';
const sale = (day: string, qty: number, variant_id = 'pulpo', name = 'Pulpo'): DaySales => ({
  day,
  variant_id,
  name,
  qty,
});
const eightWeeks = forecastDays(SATURDAY).map((day) => sale(day, 10));
const rain = { rain_probability: 60, temp_min_c: 9, temp_max_c: 15 };

describe('madrid days', () => {
  it('uses the Madrid calendar in winter and in summer', () => {
    expect(madridDay(new Date('2026-12-22T23:30:00Z'))).toBe('2026-12-23');
    expect(madridDay(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02');
  });

  it.each([
    ['2026-12-24T00:59:59Z', '2026-12-23'],
    ['2026-12-24T01:00:00Z', '2026-12-24'],
    ['2026-07-01T23:59:59Z', '2026-07-01'],
    ['2026-07-02T00:00:00Z', '2026-07-02'],
    ['2027-03-28T00:59:59Z', '2027-03-27'],
    ['2027-03-28T01:00:00Z', '2027-03-28'],
  ])('counts the night until the 02:00 close as the day before: %s', (at, day) => {
    expect(businessDay(new Date(at))).toBe(day);
  });

  it('adds days over a clock change and over the end of the year', () => {
    expect(addDays('2026-10-24', 2)).toBe('2026-10-26');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('weekOf', () => {
  it.each(['2026-12-21', '2026-12-24', '2026-12-27'])('goes from Monday to Sunday for %s', (day) => {
    const week = weekOf(day);
    expect([week.length, week[0], week[6]]).toEqual([7, '2026-12-21', '2026-12-27']);
  });
});

describe('forecastItems', () => {
  it('learns from the same weekday of the 8 weeks before', () => {
    const days = forecastDays(SATURDAY);
    expect(days).toHaveLength(8);
    expect(days[0]).toBe('2026-12-19');
    expect(days[7]).toBe('2026-10-31');
  });

  it('averages the weekday and leaves other days out', () => {
    const sales = [...eightWeeks, sale('2026-12-20', 500), sale('2026-10-24', 500)];
    expect(forecastItems(SATURDAY, sales, null, false)).toEqual([
      { variant_id: 'pulpo', name: 'Pulpo', qty: 10, high_qty: 10 },
    ]);
  });

  it('lowers it with rain, raises it with a match and combines both', () => {
    expect(forecastItems(SATURDAY, eightWeeks, rain, false)[0]?.qty).toBe(9);
    expect(forecastItems(SATURDAY, eightWeeks, { ...rain, rain_probability: 59 }, false)[0]?.qty).toBe(10);
    expect(forecastItems(SATURDAY, eightWeeks, null, true)[0]?.qty).toBe(13);
    expect(forecastItems(SATURDAY, eightWeeks, rain, true)[0]?.qty).toBe(12);
  });

  it('counts only the weeks that had sales, so a new or closed bar is not halved', () => {
    const sales = [sale('2026-12-19', 6), sale('2026-12-12', 4, 'tortilla', 'Tortilla')];
    expect(forecastItems(SATURDAY, sales, null, false)).toEqual([
      { variant_id: 'pulpo', name: 'Pulpo', qty: 3, high_qty: 6 },
      { variant_id: 'tortilla', name: 'Tortilla', qty: 2, high_qty: 4 },
    ]);
  });

  it('reads the busy day between the two highest weeks, with the same rain and match', () => {
    const sales = forecastDays(SATURDAY).map((day, week) => sale(day, week + 1));
    expect(forecastItems(SATURDAY, sales, null, false)[0]).toMatchObject({ qty: 5, high_qty: 8 });
    expect(forecastItems(SATURDAY, sales, null, true)[0]).toMatchObject({ qty: 6, high_qty: 10 });
  });

  it('counts a week without the dish as zero and never goes under the average', () => {
    const sales = [sale('2026-12-19', 1), sale('2026-12-12', 9, 'tortilla', 'Tortilla')];
    const pulpo = forecastItems(SATURDAY, sales, null, false).find((item) => item.name === 'Pulpo');
    expect(pulpo).toMatchObject({ qty: 1, high_qty: 1 });
  });

  it('orders the same quantity by name and ignores returns', () => {
    const sales = [
      sale('2026-12-19', 2, 'b', 'Zamburiñas'),
      sale('2026-12-19', 2, 'a', 'Ácido'),
      sale('2026-12-19', -1, 'c'),
    ];
    expect(forecastItems(SATURDAY, sales, null, false).map((item) => item.name)).toEqual(['Ácido', 'Zamburiñas']);
  });

  it('is empty without sales', () => {
    expect(forecastItems(SATURDAY, [], rain, true)).toEqual([]);
  });
});
