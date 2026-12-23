import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAuth, createLogger, type Broker, type DbPool } from '@barpraza/service-kit';
import { BAR_PRAZA_VENUE_ID } from '@barpraza/testing';
import type { Express } from 'express';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { buildApp } from '../src/app.js';
import { createDraftsService, type DraftsDeps } from '../src/application/drafts.service.js';
import { createForecastService, type ForecastDeps } from '../src/application/forecast.service.js';

export const VENUE_ID = BAR_PRAZA_VENUE_ID;
export const ORIGIN = 'https://bp.localhost';
export const CSRF = 'csrf-token';
export const STAFF_ID = '22222222-2222-4222-8222-222222222222';
const ISSUER = 'https://identity.test';

export const broker = {
  channel: () => Promise.resolve({ close: () => Promise.resolve() }),
} as unknown as Broker;

/** A local JWKS server that signs staff, customer and service tokens shaped like the ones identity issues. */
export async function startIdentity() {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256', use: 'sig' };
  const server = createServer((_req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const sign = (audience: string, sub: string, claims: Record<string, unknown>) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'ES256', kid: 'k1' })
      .setIssuer(ISSUER)
      .setAudience(audience)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);
  return {
    auth: createAuth({
      jwksUrl: url,
      issuer: ISSUER,
      staffCookie: '__Host-bp_s_at',
      denylist: { has: () => Promise.resolve(false) },
    }),
    signStaff: (permissions: string[], extra: Record<string, unknown> = {}) =>
      sign('staff', STAFF_ID, { venue_id: VENUE_ID, role: 'staff', permissions, ...extra }),
    signCustomer: (sub: string) => sign('customer', sub, {}),
    signService: (scope: string) => sign('service', 'scheduler', { scope }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type Identity = Awaited<ReturnType<typeof startIdentity>>;

const notUsed = () => Promise.reject(new Error('not used in this test'));

export type Fakes = Partial<Omit<ForecastDeps, 'pool'> & Omit<DraftsDeps, 'pool'>> & {
  isEnabled?: (key: string) => Promise<boolean>;
};

/** The app under test, wired like main.ts, with fakes for the providers and the other services. */
export function testApp(auth: Identity['auth'], pool: DbPool, fakes: Fakes = {}): Express {
  const logger = createLogger('silent');
  const now = () => new Date();
  return buildApp({
    serviceName: 'bp-intel',
    pool,
    logger,
    broker,
    auth,
    staffCookie: '__Host-bp_s_at',
    csrf: { allowedOrigins: [ORIGIN], cookieName: '__Host-bp_csrf' },
    isEnabled: fakes.isEnabled ?? (() => Promise.resolve(true)),
    forecast: createForecastService({
      pool,
      logger,
      now,
      venueId: VENUE_ID,
      weather: { forecast: notUsed },
      fixtures: { matches: notUsed },
      readSales: notUsed,
      readStock: notUsed,
      draftEvent: notUsed,
      ...fakes,
    }),
    drafts: createDraftsService({
      pool,
      logger,
      now,
      llm: { complete: notUsed },
      catalog: { product: notUsed, writeDescription: notUsed },
      dailyTokens: 1000,
      ...fakes,
    }),
  });
}

/** The headers of a signed in staff member that sends a change from the panel. */
export async function staffHeaders(identity: Identity, permissions: string[], extra: Record<string, unknown> = {}) {
  const token = await identity.signStaff(permissions, { stf: STAFF_ID, name: 'Uxía Test', ...extra });
  return {
    Cookie: `__Host-bp_s_at=${token}; __Host-bp_csrf=${CSRF}`,
    'X-CSRF-Token': CSRF,
    Origin: ORIGIN,
  };
}
