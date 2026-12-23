import { runMigrations } from '@barpraza/service-kit';
import { startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { forecastDays } from '../src/domain/forecast.js';
import { ServiceUnavailable } from '../src/infrastructure/internal-api.js';
import type { EventDraft } from '../src/infrastructure/platform-clients.js';
import type { Match } from '../src/ports/providers.js';
import { startIdentity, staffHeaders, testApp, type Fakes, type Identity } from './helpers.js';

const NOW = new Date('2026-12-25T03:00:00Z');
const TOMORROW = '2026-12-26';
const sales = forecastDays(TOMORROW).map((day) => ({ day, variant_id: 'v1', name: 'Pulpo', qty: 10 }));
const match = (over: Partial<Match> = {}): Match => ({
  id: 'm1',
  competition: 'LaLiga',
  home: 'Celta',
  away: 'Deportivo',
  kickoff: '2026-12-26T21:00:00+01:00',
  ...over,
});
const rainy = { day: TOMORROW, rain_probability: 80, temp_min_c: 9, temp_max_c: 15 };

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let drafted: EventDraft[];

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase();
  await runMigrations(db.pool, 'migrations');
  identity = await startIdentity();
});
afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});
beforeEach(async () => {
  drafted = [];
  for (const table of ['weather_snapshots', 'fixture_feeds', 'demand_forecasts', 'outbox']) {
    await db.pool.query(`DELETE FROM ${table}`);
  }
});

const app = (fakes: Fakes = {}) =>
  testApp(identity.auth, db.pool, {
    now: () => NOW,
    weather: { forecast: () => Promise.resolve([rainy]) },
    fixtures: { matches: () => Promise.resolve([match()]) },
    readSales: () => Promise.resolve(sales),
    draftEvent: (draft) => {
      drafted.push(draft);
      return Promise.resolve(true);
    },
    ...fakes,
  });

const runJob = async (name: string, fakes?: Fakes, scope = 'jobs.run') =>
  request(app(fakes))
    .post(`/internal/jobs/${name}`)
    .set('Authorization', `Bearer ${await identity.signService(scope)}`);

const follow = async (teams: unknown) =>
  request(app())
    .put('/api/v1/fixture-feeds')
    .set(await staffHeaders(identity, ['content.manage']))
    .send({ teams });

async function published(): Promise<unknown[]> {
  const [rows] = await db.pool.query<RowDataPacket[]>("SELECT payload FROM outbox WHERE type = 'forecast.updated'");
  return rows.map((row) => (row['payload'] as { data: unknown }).data);
}

describe('followed teams', () => {
  it('replaces the list, without repeated names, and audits it', async () => {
    expect((await follow(['Deportivo', 'Celta', 'celta'])).body).toEqual({ teams: ['Celta', 'Deportivo'] });
    expect((await follow(['Celta'])).body).toEqual({ teams: ['Celta'] });
    const read = await request(app())
      .get('/api/v1/fixture-feeds')
      .set(await staffHeaders(identity, ['content.manage']));
    expect(read.body).toEqual({ teams: ['Celta'] });
    const [audits] = await db.pool.query<RowDataPacket[]>("SELECT id FROM outbox WHERE type LIKE 'audit%'");
    expect(audits).toHaveLength(2);
  });

  it.each([[['C']], [Array.from({ length: 21 }, (_, n) => `Team ${String(n)}`)], ['Celta'], [[7]]])(
    'refuses %j',
    async (teams) => {
      expect((await follow(teams)).status).toBe(422);
    },
  );

  it('refuses a change without the CSRF token', async () => {
    const { Cookie } = await staffHeaders(identity, ['content.manage']);
    const answer = await request(app()).put('/api/v1/fixture-feeds').set({ Cookie }).send({ teams: [] });
    expect(answer.status).toBe(403);
  });
});

describe('weather job', () => {
  it('stores the days, and a second run replaces them', async () => {
    expect((await runJob('weather-sync')).body).toEqual({ job: 'weather-sync', status: 'ok', days: 1 });
    await runJob('weather-sync');
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT rain_probability FROM weather_snapshots');
    expect(rows).toEqual([{ rain_probability: 80 }]);
  });

  it('answers unavailable when the provider fails', async () => {
    const answer = await runJob('weather-sync', { weather: { forecast: () => Promise.reject(new Error('down')) } });
    expect(answer.body).toEqual({ job: 'weather-sync', status: 'unavailable', days: 0 });
  });
});

describe('forecast job', () => {
  it('stores and publishes the prep list with the weather and the match, and drafts the match', async () => {
    await follow(['celta']);
    await runJob('weather-sync');
    const answer = await runJob('forecast');
    expect(answer.body).toEqual({
      job: 'forecast',
      day: TOMORROW,
      items: 1,
      weather_used: true,
      matches: 1,
      fixtures: 'ok',
    });
    expect(await published()).toEqual([
      {
        day: TOMORROW,
        weather: { rain_probability: 80, temp_min_c: 9, temp_max_c: 15 },
        matches: ['Celta - Deportivo'],
        items: [{ variant_id: 'v1', name: 'Pulpo', qty: 12 }],
      },
    ]);
    expect(drafted).toEqual([
      {
        source_ref: 'fixture:m1',
        title: 'Celta - Deportivo',
        category: 'football',
        description: 'LaLiga',
        starts_at: '2026-12-26T20:00:00.000Z',
      },
    ]);
  });

  it('forecasts without weather when none is stored or it is old', async () => {
    expect((await runJob('forecast')).body).toMatchObject({ weather_used: false, matches: 0, fixtures: 'ok' });
    await runJob('weather-sync', { now: () => new Date('2026-12-23T03:00:00Z') });
    expect((await runJob('forecast')).body).toMatchObject({ weather_used: false });
    expect(await published()).toEqual([
      expect.objectContaining({ weather: null }),
      expect.objectContaining({ weather: null }),
    ]);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT weather FROM demand_forecasts');
    expect(rows).toEqual([{ weather: null }]);
  });

  it('forecasts without matches when the fixtures provider fails', async () => {
    await follow(['Celta']);
    const answer = await runJob('forecast', { fixtures: { matches: () => Promise.reject(new Error('down')) } });
    expect(answer.body).toMatchObject({ items: 1, fixtures: 'unavailable', matches: 0 });
  });

  it('drafts a later match without counting it for tomorrow, and skips past and unfollowed ones', async () => {
    await follow(['Deportivo']);
    const matches = [
      match({ id: 'later', kickoff: '2026-12-28T21:00:00+01:00' }),
      match({ id: 'past', kickoff: '2026-12-24T21:00:00+01:00' }),
      match({ id: 'other', home: 'Lugo', away: 'Racing' }),
    ];
    await runJob('forecast', { fixtures: { matches: () => Promise.resolve(matches) } });
    expect(drafted.map((draft) => draft.source_ref)).toEqual(['fixture:later']);
    expect(await published()).toEqual([
      expect.objectContaining({ matches: [], items: [expect.objectContaining({ qty: 10 })] }),
    ]);
  });

  it('counts only new drafts and goes on when one cannot be saved', async () => {
    await follow(['Celta']);
    const matches = [match(), match({ id: 'm2' }), match({ id: 'm3' })];
    const answer = await runJob('forecast', {
      fixtures: { matches: () => Promise.resolve(matches) },
      draftEvent: ({ source_ref }) =>
        source_ref === 'fixture:m1' ? Promise.reject(new Error('down')) : Promise.resolve(source_ref === 'fixture:m2'),
    });
    expect(answer.body).toMatchObject({ matches: 1 });
  });

  it('answers 502 and stores nothing when the sales cannot be read', async () => {
    const down = await runJob('forecast', { readSales: () => Promise.reject(new ServiceUnavailable('down')) });
    expect([down.status, down.body.error.code]).toEqual([502, 'sales_unavailable']);
    expect((await runJob('forecast', { readSales: () => Promise.reject(new Error('bug')) })).status).toBe(500);
    expect(await published()).toEqual([]);
  });

  it('answers 409 while its flag is off', async () => {
    const answer = await runJob('forecast', { isEnabled: () => Promise.resolve(false) });
    expect([answer.status, answer.body.error.code]).toEqual([409, 'feature_disabled']);
  });

  it('refuses another scope and a browser', async () => {
    expect((await runJob('forecast', {}, 'sales.read')).status).toBe(403);
    const browser = await request(app())
      .post('/internal/jobs/forecast')
      .set('Cookie', 'a=1')
      .set('Authorization', `Bearer ${await identity.signService('jobs.run')}`);
    expect(browser.status).toBe(403);
  });
});
