import { describe, expect, it } from 'vitest';
import { createInternalApi, ServiceUnavailable } from '../../src/infrastructure/internal-api.js';
import {
  createAgendaClient,
  createCatalogClient,
  createFlags,
  createSalesClient,
  createStockClient,
} from '../../src/infrastructure/platform-clients.js';
import { startHttpServer } from '../http-server.js';

const getServiceToken = (scope: string) => Promise.resolve(`token-${scope}`);
const apiOf = (baseUrl: string) => createInternalApi({ baseUrl, getServiceToken });
const NOBODY = 'http://127.0.0.1:9';

describe('createInternalApi', () => {
  it('is ServiceUnavailable when nobody listens, when it fails and without a token', async () => {
    await expect(apiOf(NOBODY)('s', '/x')).rejects.toBeInstanceOf(ServiceUnavailable);
    const server = await startHttpServer(() => ({ status: 500 }));
    await expect(apiOf(server.url)('s', '/x')).rejects.toBeInstanceOf(ServiceUnavailable);
    const noToken = createInternalApi({ baseUrl: server.url, getServiceToken: () => Promise.reject(new Error('no')) });
    await expect(noToken('s', '/x')).rejects.toBeInstanceOf(ServiceUnavailable);
    await server.close();
  });
});

describe('sales client', () => {
  it('reads the sales of a period with its scope', async () => {
    const items = [{ day: '2026-12-19', variant_id: 'v1', name: 'Pulpo', qty: 3 }];
    const server = await startHttpServer(() => ({ status: 200, body: { items } }));
    expect(await createSalesClient(apiOf(server.url))('2026-10-31', '2026-12-19')).toEqual(items);
    expect(server.seen[0]).toMatchObject({
      url: '/internal/item-sales?from=2026-10-31&to=2026-12-19',
      authorization: 'Bearer token-sales.read',
    });
    await server.close();
  });

  it('is ServiceUnavailable when reports refuses', async () => {
    const server = await startHttpServer(() => ({ status: 403, body: {} }));
    await expect(createSalesClient(apiOf(server.url))('a', 'b')).rejects.toBeInstanceOf(ServiceUnavailable);
    await server.close();
  });
});

describe('stock client', () => {
  it('reads the recipes and the quantity of each stock item', async () => {
    const line = { variant_id: 'v1', stock_item_id: 'i1', quantity_milli: 250_000 };
    const item = { id: 'i1', name: 'Pulpo', unit: 'g', on_hand_milli: -5, tracking: true };
    const server = await startHttpServer(({ url }) => ({
      status: 200,
      body: url === '/internal/recipes' ? { lines: [line] } : { items: [{ ...item, supplier: null }] },
    }));
    expect(await createStockClient(apiOf(server.url))()).toEqual({ recipes: [line], items: [item] });
    expect(server.seen.map((call) => call.authorization)).toEqual(Array(2).fill('Bearer token-recipes.read'));
    await server.close();
  });
});

describe('agenda client', () => {
  it('drafts an event and says whether it is new', async () => {
    const server = await startHttpServer(() => ({ status: 200, body: { id: 'e1', created: false } }));
    const draft = {
      source_ref: 'fixture:1',
      title: 'Celta - Deportivo',
      category: 'football' as const,
      description: 'LaLiga',
      starts_at: '2026-12-24T20:00:00.000Z',
    };
    expect(await createAgendaClient(apiOf(server.url))(draft)).toBe(false);
    expect(server.seen[0]).toMatchObject({ method: 'POST', authorization: 'Bearer token-events.draft' });
    expect(JSON.parse(String(server.seen[0]?.body))).toEqual(draft);
    await server.close();
  });
});

describe('catalog client', () => {
  const text = { locale: 'gl' as const, description: 'Polbo', staff_id: 's1', staff_name: 'Uxía' };

  it('reads a dish and is null when the menu does not show it', async () => {
    const server = await startHttpServer(({ url }) =>
      url === '/api/v1/products/p1'
        ? { status: 200, body: { name: 'Pulpo', description: null, badge: null } }
        : { status: 404, body: {} },
    );
    const catalog = createCatalogClient(server.url, apiOf(server.url));
    expect(await catalog.product('p1')).toEqual({ name: 'Pulpo', description: null });
    expect(await catalog.product('../internal')).toBeNull();
    expect(server.seen[1]?.url).toBe('/api/v1/products/..%2Finternal');
    await server.close();
  });

  it('writes an accepted description', async () => {
    const server = await startHttpServer(() => ({ status: 204 }));
    await createCatalogClient(server.url, apiOf(server.url)).writeDescription('p1', text);
    expect(server.seen[0]).toMatchObject({ method: 'PUT', url: '/internal/products/p1/description' });
    await server.close();
  });

  it('is ServiceUnavailable when catalog is down or refuses the text', async () => {
    const down = createCatalogClient(NOBODY, apiOf(NOBODY));
    await expect(down.product('p1')).rejects.toBeInstanceOf(ServiceUnavailable);
    const server = await startHttpServer(() => ({ status: 404 }));
    const catalog = createCatalogClient(server.url, apiOf(server.url));
    await expect(catalog.writeDescription('p1', text)).rejects.toBeInstanceOf(ServiceUnavailable);
    await server.close();
  });
});

describe('createFlags', () => {
  it('is off until ops answers, keeps an answer 30 seconds and the last one when ops is down', async () => {
    let time = 0;
    let up = false;
    let enabled = true;
    const server = await startHttpServer(() =>
      up
        ? {
            status: 200,
            body: {
              items: [
                { key: 'a', enabled },
                { key: 'b', enabled: false },
              ],
            },
          }
        : { status: 503 },
    );
    const isEnabled = createFlags(apiOf(server.url), () => time);
    expect(await isEnabled('a')).toBe(false);
    up = true;
    expect(await isEnabled('a')).toBe(true);
    expect(await isEnabled('b')).toBe(false);
    enabled = false;
    time = 29_999;
    expect(await isEnabled('a')).toBe(true);
    up = false;
    time = 30_000;
    expect(await isEnabled('a')).toBe(true);
    up = true;
    expect(await isEnabled('a')).toBe(false);
    await server.close();
  });

  it('reads the clock of the system by default', async () => {
    const server = await startHttpServer(() => ({ status: 200, body: { items: [{ key: 'a', enabled: true }] } }));
    const isEnabled = createFlags(apiOf(server.url));
    expect(await isEnabled('a')).toBe(true);
    expect(await isEnabled('a')).toBe(true);
    expect(server.seen).toHaveLength(1);
    await server.close();
  });
});
