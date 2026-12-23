/**
 * Public contracts of the store product page (`GET /store/products/:slug`, HU-WEB-04). Same rule as `store.ts`: only what an
 * anonymous visitor may see, so no cost, supplier, tariff or the sellers' notes of an equivalence.
 */
import type { StoreProductCard, StoreProductDetail, StoreStockLevel } from './store';

/** A filled technical field of the product, ready to show. */
export interface StoreSpec {
  /** field key of the category (`seal`, `dynamicLoad`…), the one the glossary reads; `weight` for the weight */
  key: string;
  label: string;
  value: string;
}

/** `ask`: the branch shows no units but the store does not state that it has none (capped product). */
export type StoreBranchStockLevel = StoreStockLevel | 'ask';

export interface StoreBranchStock {
  branchId: string;
  name: string;
  city: string;
  quantity: number;
  level: StoreBranchStockLevel;
}

/** `substitute` replaces the product but is not a technical equivalent. */
export type StoreAlternativeKind = 'equivalent' | 'substitute';

export interface StoreAlternativeDifference {
  label: string;
  /** value on the product being viewed; null when it has none */
  source: string | null;
  /** value on the alternative; null when it has none */
  other: string | null;
}

export interface StoreAlternative {
  product: StoreProductCard;
  kind: StoreAlternativeKind;
  differences: StoreAlternativeDifference[];
}

export interface StoreProductPage extends StoreProductDetail {
  /** the company's own code of the product (`RL-000001`), the one already in its slug; `code` is the manufacturer's */
  sku: string;
  specs: StoreSpec[];
  /** kg, as a decimal string; null when unknown */
  weight: string | null;
  /** branches of the website with their share of the visible stock; they never add up to more than `stock.quantity` */
  branches: StoreBranchStock[];
  /** stored datasheet file name, served by `GET /store/files/datasheet/:file`; null while there is none */
  datasheet: string | null;
  /** with stock first */
  equivalents: StoreAlternative[];
  related: StoreProductCard[];
}

/**
 * Shares the visible stock of a product among branches: one unit at a time, in the order given, never past what each one has. The sum
 * is `min(total, sum of available)`, so the cap already applied to `total` also bounds every branch.
 */
export function shareBranchStock(total: number, available: readonly number[]): number[] {
  const shares = available.map(() => 0);
  let left = Math.max(0, Math.min(total, available.reduce((sum, n) => sum + Math.max(0, n), 0)));
  while (left > 0) {
    for (let i = 0; i < shares.length && left > 0; i++) {
      if (shares[i] < available[i]) {
        shares[i]++;
        left--;
      }
    }
  }
  return shares;
}
