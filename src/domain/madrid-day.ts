const DAY_MS = 24 * 60 * 60 * 1000;
const madrid = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' });

/** The Madrid calendar day of an instant, as YYYY-MM-DD. */
export const madridDay = (at: Date): string => madrid.format(at);

/** The day that comes a number of days after another one, or before it with a negative number. */
export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);

/** The seven days, from Monday to Sunday, of the week of a day. */
export function weekOf(day: string): string[] {
  const sinceMonday = (new Date(day).getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => addDays(day, index - sinceMonday));
}
