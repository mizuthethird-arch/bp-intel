import type { ForecastItem } from './forecast.js';

export interface Stock {
  recipes: { variant_id: string; stock_item_id: string; quantity_milli: number }[];
  items: { id: string; name: string; unit: 'g' | 'ml' | 'unit'; on_hand_milli: number; tracking: boolean }[];
}

export interface PrepItem extends ForecastItem {
  /** The portions the stock is enough for. Null without a recipe or without the stock. */
  stock_qty: number | null;
  missing: { name: string; unit: 'g' | 'ml' | 'unit'; quantity_milli: number } | null;
}

/** What the stock is enough for, and the ingredient that runs out first with what is missing for a busy day. */
export function withStock(item: ForecastItem, stock: Stock | null): PrepItem {
  const ingredients = (stock?.recipes ?? [])
    .filter((line) => line.variant_id === item.variant_id)
    .flatMap((line) => {
      const ingredient = stock?.items.find((candidate) => candidate.id === line.stock_item_id && candidate.tracking);
      if (!ingredient) return [];
      const onHand = Math.max(0, ingredient.on_hand_milli);
      return [
        { ingredient, onHand, perPortion: line.quantity_milli, portions: Math.floor(onHand / line.quantity_milli) },
      ];
    })
    .sort((a, b) => a.portions - b.portions);
  const first = ingredients[0];
  if (!first) return { ...item, stock_qty: null, missing: null };
  const missing = item.high_qty * first.perPortion - first.onHand;
  return {
    ...item,
    stock_qty: first.portions,
    missing: missing > 0 ? { name: first.ingredient.name, unit: first.ingredient.unit, quantity_milli: missing } : null,
  };
}
