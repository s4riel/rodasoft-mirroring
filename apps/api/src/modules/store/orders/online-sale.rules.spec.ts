import { canBeSoldOnline, exceedsWebStock, type OnlineSaleProduct } from './online-sale.rules';

const product = (change: Partial<OnlineSaleProduct> = {}): OnlineSaleProduct => ({
  id: 'p1',
  isPublished: true,
  status: 'ACTIVE',
  slug: 'rodamiento-6205',
  storeStockCap: null,
  ...change,
});

describe('exceedsWebStock', () => {
  it('sets no limit on the quantity of a product without a web cap', () => {
    expect(exceedsWebStock(product(), 50_000)).toBe(false);
  });

  it('refuses what is above the cap', () => {
    expect(exceedsWebStock(product({ storeStockCap: 3 }), 3)).toBe(false);
    expect(exceedsWebStock(product({ storeStockCap: 3 }), 4)).toBe(true);
    expect(exceedsWebStock(product({ storeStockCap: 0 }), 1)).toBe(true);
  });
});

describe('canBeSoldOnline', () => {
  it('refuses a hidden or inactive product and one without a page', () => {
    expect(canBeSoldOnline(product({ isPublished: false }), 1)).toBe(false);
    expect(canBeSoldOnline(product({ status: 'INACTIVE' }), 1)).toBe(false);
    expect(canBeSoldOnline(product({ slug: null }), 1)).toBe(false);
  });
});
