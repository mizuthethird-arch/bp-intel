import { loadConfig, type EnvSource } from '@barpraza/service-kit';
import { z } from 'zod';

const PROVIDER = z.enum(['mock', 'real']).default('mock');
const MOCK_KEY = 'mock';

/** Reads the settings of bp-intel on top of the common ones. A real provider needs its key. */
export function loadIntelConfig(source: EnvSource = process.env) {
  const config = loadConfig(
    {
      VENUE_ID: z.string().min(1).default('11111111-1111-1111-1111-111111111111'),
      PROVIDER_WEATHER: PROVIDER,
      PROVIDER_FIXTURES: PROVIDER,
      PROVIDER_CLAUDE_API: PROVIDER,
      WEATHER_URL: z.url(),
      WEATHER_MUNICIPALITY: z
        .string()
        .regex(/^\d{5}$/)
        .default('15030'),
      WEATHER_API_KEY: z.string().min(1).default(MOCK_KEY),
      FIXTURES_URL: z.url(),
      CLAUDE_API_URL: z.url(),
      CLAUDE_API_KEY: z.string().min(1).default(MOCK_KEY),
      CLAUDE_MODEL: z.string().min(1).default('claude-opus-5-6'),
      CLAUDE_DAILY_TOKENS: z.coerce.number().int().positive().default(100_000),
      CATALOG_URL: z.url(),
      CONTENT_URL: z.url(),
      REPORTS_URL: z.url(),
      INVENTORY_URL: z.url(),
      OPS_URL: z.url(),
      IDENTITY_URL: z.url(),
      SERVICE_CLIENT_SECRET: z.string().min(1),
      VALKEY_URL: z.url(),
      JWKS_URL: z.url(),
      JWT_ISSUER: z.string().min(1),
      STAFF_COOKIE: z.string().min(1).default('__Host-bp_s_at'),
      CSRF_COOKIE: z.string().min(1).default('__Host-bp_csrf'),
      CSRF_ALLOWED_ORIGINS: z
        .string()
        .min(1)
        .transform((value) => value.split(',').map((origin) => origin.trim())),
    },
    source,
  );
  if (config.PROVIDER_WEATHER === 'real' && config.WEATHER_API_KEY === MOCK_KEY) {
    throw new Error('WEATHER_API_KEY is required with a real weather provider');
  }
  if (config.PROVIDER_CLAUDE_API === 'real' && config.CLAUDE_API_KEY === MOCK_KEY) {
    throw new Error('CLAUDE_API_KEY is required with the real text provider');
  }
  return config;
}
