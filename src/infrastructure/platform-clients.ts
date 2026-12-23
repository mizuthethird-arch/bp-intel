import { z } from 'zod';
import type { DaySales } from '../domain/forecast.js';
import type { Locale } from '../domain/draft-prompt.js';
import type { Stock } from '../domain/prep-stock.js';
import { okJson, ServiceUnavailable, type InternalApi } from './internal-api.js';

const salesSchema = z.object({
  items: z.array(z.object({ day: z.string(), variant_id: z.string(), name: z.string(), qty: z.number().int() })),
});
const recipesSchema = z.object({
  lines: z.array(
    z.object({ variant_id: z.string(), stock_item_id: z.string(), quantity_milli: z.number().int().positive() }),
  ),
});
const stockItemsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      unit: z.enum(['g', 'ml', 'unit']),
      on_hand_milli: z.number().int(),
      tracking: z.boolean(),
    }),
  ),
});
const productSchema = z.object({ name: z.string(), description: z.string().nullable() });
const draftSchema = z.object({ created: z.boolean() });
const flagsSchema = z.object({ items: z.array(z.object({ key: z.string(), enabled: z.boolean() })) });

const FLAGS_TTL_MS = 30_000;

/** Reads from bp-reports the units sold of each dish by day. */
export function createSalesClient(api: InternalApi) {
  return async (from: string, to: string): Promise<DaySales[]> =>
    salesSchema.parse(await okJson(await api('sales.read', `/internal/item-sales?from=${from}&to=${to}`))).items;
}

/** Reads from bp-inventory the recipes and the quantity of each stock item. */
export function createStockClient(api: InternalApi) {
  return async (): Promise<Stock> => {
    const [recipes, stock] = await Promise.all([
      api('recipes.read', '/internal/recipes').then(okJson),
      api('recipes.read', '/internal/stock-items').then(okJson),
    ]);
    return { recipes: recipesSchema.parse(recipes).lines, items: stockItemsSchema.parse(stock).items };
  };
}

export interface EventDraft {
  source_ref: string;
  title: string;
  category: 'football';
  description: string;
  starts_at: string;
}

/** Drafts an event in bp-content. False when the source already had one. */
export function createAgendaClient(api: InternalApi) {
  return async (draft: EventDraft): Promise<boolean> =>
    draftSchema.parse(
      await okJson(await api('events.draft', '/internal/event-drafts', { method: 'POST', body: draft })),
    ).created;
}

export interface AcceptedDescription {
  locale: Locale;
  description: string;
  staff_id: string;
  staff_name: string;
}

/** Reads the dishes of the menu from bp-catalog and writes their accepted descriptions. */
export function createCatalogClient(catalogUrl: string, api: InternalApi) {
  return {
    async product(id: string): Promise<z.infer<typeof productSchema> | null> {
      const response = await fetch(`${catalogUrl}/api/v1/products/${encodeURIComponent(id)}`, {
        signal: AbortSignal.timeout(5000),
      }).catch((error: unknown) => {
        throw new ServiceUnavailable('catalog cannot be reached', { cause: error });
      });
      return response.status === 404 ? null : productSchema.parse(await okJson(response));
    },
    async writeDescription(productId: string, text: AcceptedDescription): Promise<void> {
      const path = `/internal/products/${encodeURIComponent(productId)}/description`;
      const response = await api('texts.write', path, { method: 'PUT', body: text });
      if (!response.ok) throw new ServiceUnavailable(`catalog answered ${String(response.status)}`);
    },
  };
}

export type CatalogClient = ReturnType<typeof createCatalogClient>;

/** Says whether a feature flag of bp-ops is on. It keeps the last answer when ops cannot be reached, and starts off. */
export function createFlags(api: InternalApi, now: () => number = Date.now) {
  let enabled = new Set<string>();
  let readAt = -Infinity;
  return async (key: string): Promise<boolean> => {
    if (now() - readAt >= FLAGS_TTL_MS) {
      try {
        const { items } = flagsSchema.parse(await okJson(await api('flags.read', '/internal/feature-flags')));
        enabled = new Set(items.filter((flag) => flag.enabled).map((flag) => flag.key));
        readAt = now();
      } catch {
        return enabled.has(key);
      }
    }
    return enabled.has(key);
  };
}

export type IsEnabled = ReturnType<typeof createFlags>;
