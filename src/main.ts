import {
  createAuth,
  createBroker,
  createLogger,
  createPool,
  createRelay,
  createSessionDenylist,
  listenForShutdown,
} from '@barpraza/service-kit';
import { Redis } from 'ioredis';
import { createClaudeLlm } from './adapters/claude-llm.js';
import { createFixturesProvider } from './adapters/fixtures-http.js';
import { createWeatherProvider } from './adapters/weather-http.js';
import { buildApp } from './app.js';
import { createDraftsService } from './application/drafts.service.js';
import { createForecastService } from './application/forecast.service.js';
import { loadIntelConfig } from './config.js';
import { createInternalApi } from './infrastructure/internal-api.js';
import {
  createAgendaClient,
  createCatalogClient,
  createFlags,
  createSalesClient,
  createStockClient,
} from './infrastructure/platform-clients.js';

const config = loadIntelConfig();
const logger = createLogger(config.LOG_LEVEL);
const pool = createPool(config);
const broker = createBroker(config.RABBITMQ_URL);
const valkey = new Redis(config.VALKEY_URL, { maxRetriesPerRequest: 1 });
valkey.on('error', (error) => logger.error({ err: error }, 'valkey failed'));
const auth = createAuth({
  jwksUrl: config.JWKS_URL,
  issuer: config.JWT_ISSUER,
  staffCookie: config.STAFF_COOKIE,
  denylist: createSessionDenylist(valkey),
  identityUrl: config.IDENTITY_URL,
  clientId: 'intel',
  clientSecret: config.SERVICE_CLIENT_SECRET,
});
const relay = createRelay({ pool, broker, onError: (error) => logger.error({ err: error }, 'outbox relay failed') });
relay.start();

const apiOf = (baseUrl: string) => createInternalApi({ baseUrl, getServiceToken: auth.getServiceToken });
const now = () => new Date();

const server = buildApp({
  serviceName: config.SERVICE_NAME,
  pool,
  logger,
  broker,
  auth,
  staffCookie: config.STAFF_COOKIE,
  csrf: { allowedOrigins: config.CSRF_ALLOWED_ORIGINS, cookieName: config.CSRF_COOKIE },
  isEnabled: createFlags(apiOf(config.OPS_URL)),
  forecast: createForecastService({
    pool,
    logger,
    now,
    venueId: config.VENUE_ID,
    weather: createWeatherProvider({
      url: config.WEATHER_URL,
      municipality: config.WEATHER_MUNICIPALITY,
      apiKey: config.WEATHER_API_KEY,
    }),
    fixtures: createFixturesProvider(config.FIXTURES_URL),
    readSales: createSalesClient(apiOf(config.REPORTS_URL)),
    readStock: createStockClient(apiOf(config.INVENTORY_URL)),
    draftEvent: createAgendaClient(apiOf(config.CONTENT_URL)),
  }),
  drafts: createDraftsService({
    pool,
    logger,
    now,
    llm: createClaudeLlm({ url: config.CLAUDE_API_URL, apiKey: config.CLAUDE_API_KEY, model: config.CLAUDE_MODEL }),
    catalog: createCatalogClient(config.CATALOG_URL, apiOf(config.CATALOG_URL)),
    dailyTokens: config.CLAUDE_DAILY_TOKENS,
  }),
}).listen(config.PORT, () => {
  logger.info({ port: config.PORT }, 'listening');
});
listenForShutdown({
  server,
  pool,
  logger,
  consumers: [relay, { stop: () => broker.close() }, { stop: async () => valkey.disconnect() }],
});
