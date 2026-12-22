import type { WebCatalogItem } from '@rodasoft/domain';
import { parseVisibility, rangeLabel, toRow, visibleStockLabel } from './web-catalog.mapper';

const item = (extra: Partial<WebCatalogItem> = {}): WebCatalogItem => ({
  id: 'p1',
  sku: 'RL-000001',
  code: '6205-2RS',
  name: 'Rodamiento 6205',
  brandName: 'SKF',
  categoryName: 'Rígidos',
  salePrice: '85.00',
  status: 'ACTIVE',
  isPublished: true,
  featured: false,
  slug: 'rodamiento-6205',
  seoTitle: null,
  seoDescription: null,
  storeStockCap: null,
  availableStock: 7,
  visibleStock: 7,
  ...extra,
});

describe('web catalog mapper', () => {
  it('shows the visible stock and, under a cap, how much is available', () => {
    expect(visibleStockLabel(item())).toBe('7');
    expect(visibleStockLabel(item({ storeStockCap: 3, visibleStock: 3 }))).toBe('3 de 7');
    expect(visibleStockLabel(item({ storeStockCap: 20, visibleStock: 7 }))).toBe('7');
  });

  it('maps a product to a table row with its store status', () => {
    expect(toRow(item()).cells['published']).toEqual({ label: 'Publicado', status: 'success' });
    expect(toRow(item({ isPublished: false })).cells['published']).toEqual({ label: 'Oculto', status: 'idle' });
    expect(toRow(item({ featured: true })).cells['featured']).toEqual({ label: 'Destacado', status: 'info' });
    expect(toRow(item()).cells['featured']).toBeNull();
  });

  it('reads the visibility filter and words the range', () => {
    expect(parseVisibility('hidden')).toBe('hidden');
    expect(parseVisibility('nope')).toBeNull();
    expect(rangeLabel(2, 25, 60)).toBe('26–50 de 60 productos');
    expect(rangeLabel(1, 0, 0)).toBe('');
  });
});
