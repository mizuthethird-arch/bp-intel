import { describe, expect, it } from 'vitest';
import { withStock, type Stock } from '../../src/domain/prep-stock.js';

const dish = { variant_id: 'v1', name: 'Pulpo á feira', qty: 8, high_qty: 10 };
const pulpo = { id: 'i1', name: 'Pulpo', unit: 'g' as const, on_hand_milli: 1_000_000, tracking: true };
const pan = { id: 'i2', name: 'Pan', unit: 'unit' as const, on_hand_milli: 50_000, tracking: true };
const stockOf = (over: Partial<Stock['items'][number]> = {}): Stock => ({
  recipes: [
    { variant_id: 'v1', stock_item_id: 'i2', quantity_milli: 1_000 },
    { variant_id: 'v1', stock_item_id: 'i1', quantity_milli: 250_000 },
    { variant_id: 'v2', stock_item_id: 'i1', quantity_milli: 1 },
  ],
  items: [{ ...pulpo, ...over }, pan],
});

describe('withStock', () => {
  it('names the ingredient that runs out first and what is missing for a busy day', () => {
    expect(withStock(dish, stockOf())).toEqual({
      ...dish,
      stock_qty: 4,
      missing: { name: 'Pulpo', unit: 'g', quantity_milli: 1_500_000 },
    });
  });

  it('misses nothing when the stock covers a busy day', () => {
    expect(withStock(dish, stockOf({ on_hand_milli: 2_500_000 }))).toMatchObject({ stock_qty: 10, missing: null });
  });

  it('reads a stock under zero as empty', () => {
    expect(withStock(dish, stockOf({ on_hand_milli: -1_000 }))).toMatchObject({
      stock_qty: 0,
      missing: { quantity_milli: 2_500_000 },
    });
  });

  it('leaves out an item that is not counted', () => {
    expect(withStock(dish, stockOf({ tracking: false }))).toMatchObject({ stock_qty: 50, missing: null });
  });

  it.each([
    ['without the stock', null],
    ['without a recipe', { recipes: [], items: [pulpo] }],
    ['with an archived ingredient', { ...stockOf(), items: [] }],
  ])('says nothing %s', (_name, stock) => {
    expect(withStock(dish, stock)).toMatchObject({ stock_qty: null, missing: null });
  });
});
