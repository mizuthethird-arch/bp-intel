import { z } from 'zod';
import type { FixturesProvider } from '../ports/providers.js';

const TIMEOUT_MS = 10_000;

const matchesSchema = z.object({
  matches: z.array(
    z.object({
      id: z.string().min(1).max(80),
      competition: z.string(),
      home: z.string().min(1).max(50),
      away: z.string().min(1).max(50),
      kickoff: z.iso.datetime({ offset: true }),
    }),
  ),
});

/** Reads the coming matches from the fixtures provider. */
export function createFixturesProvider(url: string): FixturesProvider {
  return {
    async matches() {
      const response = await fetch(`${url}/matches`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`fixtures answered ${String(response.status)}`);
      return matchesSchema.parse(await response.json()).matches;
    },
  };
}
