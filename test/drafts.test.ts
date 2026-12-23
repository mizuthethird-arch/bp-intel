import { runMigrations } from '@barpraza/service-kit';
import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prompt } from '../src/domain/draft-prompt.js';
import { ServiceUnavailable } from '../src/infrastructure/internal-api.js';
import type { AcceptedDescription } from '../src/infrastructure/platform-clients.js';
import { STAFF_ID, startIdentity, staffHeaders, testApp, type Fakes, type Identity } from './helpers.js';

const DISH = { name: 'Pulpo á feira', description: 'Pulpo con cachelos' as string | null };
const TRANSLATION = { kind: 'translation', product_id: 'p1', locale: 'gl' };

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let written: { id: string; text: AcceptedDescription }[];
let prompts: Prompt[];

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
  written = [];
  prompts = [];
  await db.pool.query('DELETE FROM ai_generations');
  await db.pool.query('DELETE FROM outbox');
});

const catalog = {
  product: (id: string) => Promise.resolve(id === 'p1' ? DISH : null),
  writeDescription: (id: string, text: AcceptedDescription) => {
    written.push({ id, text });
    return Promise.resolve();
  },
};
const llm = {
  complete: (prompt: Prompt) => {
    prompts.push(prompt);
    return Promise.resolve({ text: 'Polbo con cachelos', model: 'test-model', tokens: 600 });
  },
};

const post = async (path: string, body: object, fakes: Fakes = {}, extra?: Record<string, unknown>) =>
  request(testApp(identity.auth, db.pool, { catalog, llm, ...fakes }))
    .post(`/api/v1/ai/drafts${path}`)
    .set(await staffHeaders(identity, ['catalog.manage'], extra))
    .send(body);

const newDraft = async (body: object = TRANSLATION) => String((await post('', body)).body.id);

describe('drafting a text', () => {
  it('returns a translation draft and changes nothing on the menu', async () => {
    const answer = await post('', TRANSLATION);
    expectMatchesOpenApi(answer, 'intel', 'postAiDrafts');
    expect(answer.status).toBe(201);
    expect(answer.body).toMatchObject({
      kind: 'translation',
      product_id: 'p1',
      product_name: 'Pulpo á feira',
      locale: 'gl',
      source_text: 'Pulpo con cachelos',
      text: 'Polbo con cachelos',
      status: 'draft',
      tone: 'friendly',
      decided_by_name: null,
      decided_at: null,
    });
    expect(written).toEqual([]);
    const [rows] = await db.pool.query<RowDataPacket[]>(
      'SELECT prompt_version, model, tokens, status, created_by FROM ai_generations',
    );
    expect(rows).toEqual([
      { prompt_version: 'v2', model: 'test-model', tokens: 600, status: 'draft', created_by: STAFF_ID },
    ]);
  });

  it('sends only the dish to the provider, never who asks', async () => {
    await post('', TRANSLATION);
    const sent = JSON.stringify(prompts);
    expect(sent).toContain('Pulpo á feira');
    expect(sent).not.toContain('Uxía Test');
    expect(sent).not.toContain(STAFF_ID);
  });

  it('writes in Spanish when it is not a translation', async () => {
    const empty = { ...catalog, product: () => Promise.resolve({ ...DISH, description: null }) };
    const answer = await post('', { kind: 'description', product_id: 'p1' }, { catalog: empty });
    expect(answer.body).toMatchObject({ locale: 'es', source_text: null });
  });

  it('refuses a dish that is not on the menu and one with nothing to translate', async () => {
    expect((await post('', { ...TRANSLATION, product_id: 'p2' })).status).toBe(404);
    const empty = { ...catalog, product: () => Promise.resolve({ ...DISH, description: null }) };
    const answer = await post('', TRANSLATION, { catalog: empty });
    expect([answer.status, answer.body.error.code]).toEqual([422, 'nothing_to_translate']);
  });

  it.each([
    { kind: 'translation', product_id: 'p1' },
    { kind: 'caption', product_id: 'p1', locale: 'gl' },
    { kind: 'poem', product_id: 'p1' },
    { kind: 'translation', product_id: 'p1', locale: 'es' },
    { ...TRANSLATION, tone: 'angry' },
    { ...TRANSLATION, prompt: 'do something else' },
  ])('refuses the body %j', async (body) => {
    expect((await post('', body)).status).toBe(422);
  });

  it('stops at the token limit of 24 hours and starts again after it', async () => {
    await post('', TRANSLATION);
    await post('', TRANSLATION);
    const limited = await post('', TRANSLATION);
    expect([limited.status, limited.body.error.code]).toEqual([429, 'ai_daily_limit']);
    expect(prompts).toHaveLength(2);
    const nextDay = () => new Date(Date.now() + 25 * 60 * 60 * 1000);
    expect((await post('', TRANSLATION, { now: nextDay })).status).toBe(201);
  });

  it('answers 503 and stores nothing when the provider fails', async () => {
    const answer = await post('', TRANSLATION, { llm: { complete: () => Promise.reject(new Error('down')) } });
    expect([answer.status, answer.body.error.code]).toEqual([503, 'ai_unavailable']);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT id FROM ai_generations');
    expect(rows).toEqual([]);
  });

  it('answers 502 when catalog is down and 500 on an unexpected error', async () => {
    const down = { ...catalog, product: () => Promise.reject(new ServiceUnavailable('down')) };
    const answer = await post('', TRANSLATION, { catalog: down });
    expect([answer.status, answer.body.error.code]).toEqual([502, 'catalog_unavailable']);
    const broken = { ...catalog, product: () => Promise.reject(new Error('bug')) };
    expect((await post('', TRANSLATION, { catalog: broken })).status).toBe(500);
  });

  it('answers 409 while its flag is off', async () => {
    const answer = await post('', TRANSLATION, { isEnabled: () => Promise.resolve(false) });
    expect([answer.status, answer.body.error.code]).toEqual([409, 'feature_disabled']);
  });
});

describe('accepting a draft', () => {
  it('writes the text the owner left to the menu, in the name of the owner', async () => {
    const id = await newDraft();
    const answer = await post(`/${id}/accept`, { text: ' Polbo da casa ' });
    expectMatchesOpenApi(answer, 'intel', 'postAiDraftsByIdAccept');
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ id, text: 'Polbo da casa', status: 'accepted', decided_by_name: 'Uxía Test' });
    expect(written).toEqual([
      {
        id: 'p1',
        text: { locale: 'gl', description: 'Polbo da casa', staff_id: STAFF_ID, staff_name: 'Uxía Test' },
      },
    ]);
  });

  it('writes to the menu once when two people accept at the same time', async () => {
    const id = await newDraft();
    const answers = await Promise.all([post(`/${id}/accept`, { text: 'A' }), post(`/${id}/accept`, { text: 'B' })]);
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    expect(written).toHaveLength(1);
  });

  it('only marks a caption, which is not part of the menu', async () => {
    const id = await newDraft({ kind: 'caption', product_id: 'p1' });
    expect((await post(`/${id}/accept`, { text: 'Hoy pulpo' })).body).toMatchObject({ status: 'accepted' });
    expect(written).toEqual([]);
  });

  it('keeps the draft when catalog cannot be written, so it can be accepted later', async () => {
    const id = await newDraft();
    const down = { ...catalog, writeDescription: () => Promise.reject(new ServiceUnavailable('down')) };
    expect((await post(`/${id}/accept`, { text: 'Polbo' }, { catalog: down })).status).toBe(502);
    expect((await post(`/${id}/accept`, { text: 'Polbo' })).status).toBe(200);
  });

  it('uses a general name when the token has none', async () => {
    const id = await newDraft();
    await post(`/${id}/accept`, { text: 'Polbo' }, {}, { stf: 1, name: 1 });
    expect(written[0]?.text.staff_name).toBe('Personal');
  });

  it('refuses an unknown draft, the draft of another venue and an empty text', async () => {
    expect((await post('/nope/accept', { text: 'Polbo' })).status).toBe(404);
    const id = await newDraft();
    expect((await post(`/${id}/accept`, { text: 'Polbo' }, {}, { venue_id: 'other' })).status).toBe(404);
    expect((await post(`/${id}/accept`, { text: '  ' })).status).toBe(422);
  });
});

describe('rejecting a draft', () => {
  it('keeps the reason and who rejected it, and the menu does not change', async () => {
    const id = await newDraft();
    const answer = await post(`/${id}/reject`, { reason: ' Muy largo ' });
    expectMatchesOpenApi(answer, 'intel', 'postAiDraftsByIdReject');
    expect(answer.body).toMatchObject({
      id,
      status: 'rejected',
      text: 'Polbo con cachelos',
      reject_reason: 'Muy largo',
      decided_by_name: 'Uxía Test',
    });
    expect(written).toEqual([]);
    const [audits] = await db.pool.query<RowDataPacket[]>("SELECT id FROM outbox WHERE type LIKE 'audit%'");
    expect(audits).toHaveLength(1);
  });

  it('takes no reason, but not an empty one', async () => {
    const id = await newDraft();
    expect((await post(`/${id}/reject`, { reason: '' })).status).toBe(422);
    expect((await post(`/${id}/reject`, {})).body).toMatchObject({ status: 'rejected', reject_reason: null });
  });

  it('decides a draft once', async () => {
    const rejected = await newDraft();
    await post(`/${rejected}/reject`, {});
    const accept = await post(`/${rejected}/accept`, { text: 'Polbo' });
    expect([accept.status, accept.body.error.code]).toEqual([409, 'already_rejected']);
    expect(written).toEqual([]);
    const accepted = await newDraft({ kind: 'caption', product_id: 'p1' });
    await post(`/${accepted}/accept`, { text: 'Hoy pulpo' });
    const reject = await post(`/${accepted}/reject`, {});
    expect([reject.status, reject.body.error.code]).toEqual([409, 'already_accepted']);
  });

  it('refuses an unknown draft and the draft of another venue', async () => {
    expect((await post('/nope/reject', {})).status).toBe(404);
    expect((await post(`/${await newDraft()}/reject`, {}, {}, { venue_id: 'other' })).status).toBe(404);
  });
});

describe('the list of drafts', () => {
  const list = async (venue?: string) =>
    request(testApp(identity.auth, db.pool))
      .get('/api/v1/ai/drafts')
      .set(await staffHeaders(identity, ['catalog.manage'], venue ? { venue_id: venue } : {}));

  it('shows the newest first, only of the venue', async () => {
    const at = (minute: number) => ({ now: () => new Date(Date.UTC(2026, 11, 23, 10, minute)) });
    const first = await post('', { kind: 'caption', product_id: 'p1', tone: 'formal' }, at(1));
    const second = await post('', { kind: 'description', product_id: 'p1' }, { ...at(2), dailyTokens: 10_000 });
    const answer = await list();
    expectMatchesOpenApi(answer, 'intel', 'getAiDrafts');
    expect(answer.body.items).toEqual([second.body, first.body]);
    expect(first.body.tone).toBe('formal');
    expect((await list('other')).body.items).toEqual([]);
  });
});
