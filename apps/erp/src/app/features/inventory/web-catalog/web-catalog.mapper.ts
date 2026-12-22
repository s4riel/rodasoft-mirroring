import type { DocTableRow, SelectOption } from '@rodasoft/ui';
import type { WebCatalogItem, WebCatalogVisibility } from '@rodasoft/domain';

export const WEB_CATALOG_PAGE_SIZE = 25;

export const VISIBILITY_OPTIONS: SelectOption[] = [
  { value: 'published', label: 'Publicados' },
  { value: 'hidden', label: 'Ocultos' },
  { value: 'featured', label: 'Destacados' },
];

export function parseVisibility(value: string | null): WebCatalogVisibility | null {
  return value === 'published' || value === 'hidden' || value === 'featured' ? value : null;
}

/** "7" or "3 de 7" when a cap lowers the number the store shows. */
export function visibleStockLabel(item: Pick<WebCatalogItem, 'visibleStock' | 'availableStock' | 'storeStockCap'>): string {
  return item.storeStockCap !== null && item.visibleStock < item.availableStock
    ? `${item.visibleStock} de ${item.availableStock}`
    : String(item.visibleStock);
}

export function toRow(item: WebCatalogItem): DocTableRow {
  return {
    id: item.id,
    label: item.code,
    cells: {
      code: item.code,
      name: item.name,
      brand: item.brandName,
      price: `Bs ${Number(item.salePrice).toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      stock: visibleStockLabel(item),
      published: item.isPublished ? { label: 'Publicado', status: 'success' } : { label: 'Oculto', status: 'idle' },
      featured: item.featured ? { label: 'Destacado', status: 'info' } : null,
    },
  };
}

/** "1–25 de 120 productos", or empty when there are none. */
export function rangeLabel(page: number, shown: number, total: number): string {
  if (!total) return '';
  const from = (page - 1) * WEB_CATALOG_PAGE_SIZE + 1;
  const to = Math.min(total, from + shown - 1);
  const fmt = (n: number) => n.toLocaleString('es-BO');
  return `${fmt(from)}–${fmt(to)} de ${fmt(total)} ${total === 1 ? 'producto' : 'productos'}`;
}
