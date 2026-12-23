import { createService, pingBroker, pingDb, type Broker, type DbPool } from '@barpraza/service-kit';
import type { Express } from 'express';
import type { Logger } from 'pino';
import { registerDraftRoutes, type DraftRouteDeps } from './http/drafts.js';
import { registerForecastRoutes, type ForecastRouteDeps } from './http/forecast.js';

export interface AppDeps extends ForecastRouteDeps, DraftRouteDeps {
  serviceName: string;
  pool: DbPool;
  logger: Logger;
  broker: Broker;
}

/** Builds bp-intel: the health routes of service-kit (/readyz checks MySQL and RabbitMQ), the forecast and the drafts. */
export function buildApp(deps: AppDeps): Express {
  return createService({
    serviceName: deps.serviceName,
    logger: deps.logger,
    ping: () => pingDb(deps.pool),
    pingBroker: () => pingBroker(deps.broker),
    routes: (app) => {
      registerForecastRoutes(app, deps);
      registerDraftRoutes(app, deps);
    },
  });
}
