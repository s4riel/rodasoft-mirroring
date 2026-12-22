import { clampStorePage, clampStorePageSize, productSlug, slugify, STORE_LOW_STOCK_UNITS, storeStockLevel } from './store';

describe('slugify', () => {
  it('lowercases, strips accents and joins words with dashes', () => {
    expect(slugify('Rodamiento Rígido de Bolas 6204-2RS')).toBe('rodamiento-rigido-de-bolas-6204-2rs');
    expect(slugify('  Ñandú / Cojinete  ')).toBe('nandu-cojinete');
  });

  it('returns an empty string when nothing is usable', () => {
    expect(slugify('***')).toBe('');
  });
});

describe('productSlug', () => {
  it('appends the sku so two products with the same name differ', () => {
    expect(productSlug('Rodamiento 6204', 'RL-000001')).toBe('rodamiento-6204-rl-000001');
    expect(productSlug('Rodamiento 6204', 'RL-000002')).not.toBe(productSlug('Rodamiento 6204', 'RL-000001'));
  });

  it('works with an empty name', () => {
    expect(productSlug('', 'RL-000003')).toBe('rl-000003');
  });
});

describe('storeStockLevel', () => {
  it('is out at zero or less, low up to the threshold and in stock above it', () => {
    expect(storeStockLevel(0)).toBe('out');
    expect(storeStockLevel(-2)).toBe('out');
    expect(storeStockLevel(1)).toBe('low');
    expect(storeStockLevel(STORE_LOW_STOCK_UNITS)).toBe('low');
    expect(storeStockLevel(STORE_LOW_STOCK_UNITS + 1)).toBe('in_stock');
  });
});

describe('store paging clamps', () => {
  it('falls back to page 1 and the default size, and caps the page size', () => {
    expect(clampStorePage(undefined)).toBe(1);
    expect(clampStorePage(0)).toBe(1);
    expect(clampStorePage(4)).toBe(4);
    expect(clampStorePageSize(undefined)).toBe(24);
    expect(clampStorePageSize(500)).toBe(48);
    expect(clampStorePageSize(10)).toBe(10);
  });
});
