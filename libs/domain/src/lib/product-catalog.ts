/** Product catalog contracts and pure rules shared by the API and the ERP (HU-INV-01, 02, 03). */

import { normalizePair, type PosEquivalentItem } from './equivalence';
import { Decimal } from './money';
import type { PosStockStatus } from './pos-cart';

export const PRODUCT_PAGE_SIZE_DEFAULT = 25;
export const PRODUCT_PAGE_SIZE_MAX = 100;

export type ProductStatusFilter = 'ACTIVE' | 'INACTIVE' | 'DRAFT';

/** Product status (mirrors the Prisma enum). DRAFT is an unfinished product from the creation wizard (HU-INV-06). */
export type ProductStatus = ProductStatusFilter;

/**
 * Whether a product can be sold. Only ACTIVE can: sales, quotes, the POS and the web store all use this (and the
 * API's `?sellable=true`), so a deactivated product stays in the catalog and its history without being offered.
 */
export function isSellable(status: ProductStatus): boolean {
  return status === 'ACTIVE';
}

/** `POST /inventory/products/:id/deactivate|reactivate`: the product as the status change leaves it. */
export interface ProductStatusResponse {
  id: string;
  sku: string;
  status: ProductStatus;
  updatedAt: string;
}

/** Filters of the product list. There is intentionally no branch filter. */
export interface ProductListFilters {
  countryId?: string;
  categoryId?: string;
  subcategoryId?: string;
  brandId?: string;
  status?: ProductStatusFilter;
  /** Free text: code, SKU, name, brand or a measurement such as "25x52x15". */
  search?: string;
}

export interface ProductListQuery extends ProductListFilters {
  /** Branch whose stock is shown in `branchStock`. It is not a filter. */
  branchId?: string;
  page: number;
  pageSize: number;
}

/** Single source of the internal SKU prefix (decision #32); it moves to company settings with HU-INV-06. */
export const SKU_PREFIX = 'RL-';
const SKU_DIGITS = 6;

/** `formatSku('RL-', 7)` → `RL-000007`. */
export function formatSku(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(SKU_DIGITS, '0')}`;
}

/** Number of a SKU built by `formatSku`; null for any other shape (imported or legacy SKUs). */
export function parseSkuNumber(sku: string, prefix: string): number | null {
  if (!sku.startsWith(prefix)) return null;
  const digits = sku.slice(prefix.length);
  return digits.length >= SKU_DIGITS && /^\d+$/.test(digits) ? Number(digits) : null;
}

export type ProductCopyPart = 'dimensions' | 'specifications' | 'price' | 'media' | 'equivalences';

/** Parts copied by default in the duplicate dialog (Figma IN-19). */
export const DEFAULT_COPY_PARTS: readonly ProductCopyPart[] = ['dimensions', 'specifications', 'price'];

export interface DuplicateProductRequest {
  manufacturerCode: string;
  brandId: string;
  /** Industry (country of origin) of the copy. */
  countryId: string | null;
  copy: ProductCopyPart[];
}

export interface DuplicateProductResponse {
  id: string;
  sku: string;
  /** DRAFT when the price was not copied: the copy still needs one (HU-INV-06), so it opens in the wizard. */
  status: 'ACTIVE' | 'DRAFT';
}

export interface ProductDimensionValues {
  innerDiameter: string | null;
  outerDiameter: string | null;
  width: string | null;
  weight: string | null;
}

/** The fields of a product that a copy can inherit. Money travels as decimal strings. */
export interface DuplicateSource {
  name: string;
  categoryId: string;
  unit: string;
  salePrice: string;
  cost: string | null;
  attributes: Record<string, unknown>;
  photos: string[];
  datasheetUrl: string | null;
  dimensions: ProductDimensionValues | null;
}

export interface DuplicatePayload {
  manufacturerCode: string;
  brandId: string;
  countryId: string | null;
  categoryId: string;
  name: string;
  unit: string;
  status: 'ACTIVE' | 'DRAFT';
  salePrice: string;
  cost: string | null;
  attributes: Record<string, unknown>;
  photos: string[];
  datasheetUrl: string | null;
  dimensions: ProductDimensionValues | null;
}

/**
 * What the copy of a product contains. Name, category and unit are always copied; the rest only with its
 * part. The copy never inherits stock. Without `price` it is a DRAFT at 0.00, because an ACTIVE product needs a
 * price (HU-INV-06); with `price` it is ACTIVE.
 */
export function buildDuplicate(source: DuplicateSource, request: DuplicateProductRequest): DuplicatePayload {
  const has = (part: ProductCopyPart) => request.copy.includes(part);
  return {
    manufacturerCode: request.manufacturerCode.trim(),
    brandId: request.brandId,
    countryId: request.countryId,
    categoryId: source.categoryId,
    name: source.name,
    unit: source.unit,
    status: has('price') ? 'ACTIVE' : 'DRAFT',
    salePrice: has('price') ? source.salePrice : '0.00',
    cost: has('price') ? source.cost : null,
    attributes: has('specifications') ? { ...source.attributes } : {},
    photos: has('media') ? [...source.photos] : [],
    datasheetUrl: has('media') ? source.datasheetUrl : null,
    dimensions: has('dimensions') && source.dimensions ? { ...source.dimensions } : null,
  };
}

/**
 * Equivalence rows that link a copy to every equivalent of its source, in canonical order (`a < b`). The copy is not
 * made equivalent to the source itself, and the copy's own id (it cannot be in the list) is never paired with itself.
 */
export function equivalencePairsForCopy(copyId: string, equivalentIds: readonly string[]): [string, string][] {
  const unique = [...new Set(equivalentIds)].filter((id) => id !== copyId);
  return unique.map((id) => normalizePair(copyId, id));
}

export interface ProductBrandSummary {
  id: string;
  name: string;
  logoUrl: string | null;
}

export interface ProductCountrySummary {
  id: string;
  code: string;
  name: string;
}

/** A technical value of a product as the list shows it in the description: "Material: Acero", "Carga dinámica C: 14,8 kN". */
export interface ProductListSpec {
  label: string;
  value: string;
}

/** The measures have their own part of the description ("Medidas") when the product has them. */
const LIST_SPEC_MEASURE_KEYS = ['innerDiameter', 'outerDiameter', 'width'];

/** "technicalNotes" -> "Technical notes": the label of a value that has no definition (a field removed from the category). */
function labelOfKey(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function textOfValue(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw).replace('.', ',');
  if (typeof raw === 'boolean') return raw ? 'Sí' : 'No';
  return null;
}

/** Display text of a stored attribute value (comma decimals, Sí/No); `null` when it has none. */
export const attributeValueText = textOfValue;

/**
 * Everything filled in `products.attributes`, for the list description: first the category's fields in definition order,
 * with their label and unit, then any other stored key (a field the category no longer defines) under its own name, so no
 * saved data is left out. Numbers are written with a comma; the first `limit` are kept (the list cell shows two lines and
 * the tooltip shows them all). The measure fields are left out when `hasMeasures`: the description shows them as "Medidas".
 */
export function summarizeSpecs(
  definitions: readonly { key: string; label: string; type: AttributeKind; unit: string | null }[],
  attributes: Readonly<Record<string, unknown>>,
  { limit = 12, hasMeasures = true }: { limit?: number; hasMeasures?: boolean } = {},
): ProductListSpec[] {
  const skipped = (key: string) => hasMeasures && LIST_SPEC_MEASURE_KEYS.includes(key);
  const specs: ProductListSpec[] = [];
  for (const d of definitions) {
    if (skipped(d.key)) continue;
    const text = textOfValue(attributes[d.key]);
    if (text === null) continue;
    specs.push({ label: d.label, value: d.unit && d.type === 'NUMBER' ? `${text} ${d.unit}` : text });
  }
  const defined = new Set(definitions.map((d) => d.key));
  for (const [key, raw] of Object.entries(attributes)) {
    if (defined.has(key) || skipped(key)) continue;
    const text = textOfValue(raw);
    if (text !== null) specs.push({ label: labelOfKey(key), value: text });
  }
  return specs.slice(0, limit);
}

export interface ProductListItem {
  id: string;
  sku: string;
  manufacturerCode: string;
  name: string;
  photoUrl: string | null;
  /** Every photo, in order: the list thumbnail opens them in the gallery viewer. `photoUrl` is the first. */
  photos: string[];
  brand: ProductBrandSummary;
  country: ProductCountrySummary | null;
  /** Root category; `icon` is the glyph name the ERP draws when the product has no photo. */
  category: { id: string; name: string; icon: string };
  subcategory: { id: string; name: string } | null;
  /** d × D × B in mm, and the weight in kg, as strings to avoid float rounding. */
  dimensions: { innerDiameter: string | null; outerDiameter: string | null; width: string | null; weight?: string | null } | null;
  /** Filled technical fields, in definition order (see `summarizeSpecs`). */
  specs: ProductListSpec[];
  totalStock: number;
  /** Stock in the warehouses of the selected branch; null when no branch is selected ("all branches"). */
  branchStock: number | null;
  /** Decimal string, scale 2. */
  salePrice: string;
  status: ProductStatus;
  /** True when the product has stock movements: it can only be deactivated, never deleted (HU-INV-09). */
  hasMovements: boolean;
}

export interface ProductListResponse {
  items: ProductListItem[];
  page: number;
  pageSize: number;
  total: number;
  /** True when the company has no products at all (first use), regardless of the filters. */
  catalogEmpty: boolean;
}

export interface ProductFilterOptions {
  countries: { id: string; code: string; name: string }[];
  brands: { id: string; name: string; logoUrl: string | null; countryId: string | null }[];
  categories: { id: string; name: string; icon: string; subcategories: { id: string; name: string }[] }[];
}

export interface Measurement {
  innerDiameter: string;
  outerDiameter: string;
  width: string;
}

const MEASUREMENT_RE =
  /^\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(?:mm)?\s*$/i;

/** Reads "25x52x15" (also "25×52×15 mm", "17,5x40x12") as d × D × B; null when the text is not a measurement. */
export function parseMeasurement(term: string): Measurement | null {
  const m = MEASUREMENT_RE.exec(term);
  if (!m) return null;
  const [d, D, B] = [m[1], m[2], m[3]].map((v) => v.replace(',', '.'));
  return { innerDiameter: d, outerDiameter: D, width: B };
}

/** Inclusive range a typed measure matches, as fixed-point strings (they go straight into a decimal filter). */
export interface MeasureRange {
  min: string;
  max: string;
}

/** A partial measurement search: the inner diameter always, then the outer diameter and the width when typed. */
export interface MeasurementSearch {
  innerDiameter: MeasureRange;
  outerDiameter?: MeasureRange;
  width?: MeasureRange;
}

const MEASURE = String.raw`(\d+(?:[.,]\d+)?)`;
const SEPARATOR = String.raw`\s*[x×*]\s*`;
const MEASUREMENT_SEARCH_RE = new RegExp(`^\\s*${MEASURE}(?:${SEPARATOR}${MEASURE}(?:${SEPARATOR}${MEASURE})?)?\\s*(?:mm)?\\s*$`, 'i');

/** The range a typed value matches: ± half a unit of its last decimal ("17.5" → 17.45…17.55, "17" → 16.5…17.5). */
export function measureRange(typed: string): MeasureRange {
  const text = typed.replace(',', '.');
  const decimals = text.includes('.') ? text.length - text.indexOf('.') - 1 : 0;
  const value = Number(text);
  const tolerance = 0.5 * 10 ** -decimals;
  const places = decimals + 1;
  return { min: (value - tolerance).toFixed(places), max: (value + tolerance).toFixed(places) };
}

/**
 * Reads a measurement typed in the search box, complete or not: one value is the inner diameter ("17.5"), two are d × D
 * ("17,5x40") and three are d × D × B ("17.5x40x12"); the separators are `x`, `×` or `*` and `mm` is optional. Each value
 * matches within half a unit of its last decimal. Null when the text is not a measurement.
 */
export function parseMeasurementSearch(term: string): MeasurementSearch | null {
  const m = MEASUREMENT_SEARCH_RE.exec(term);
  if (!m) return null;
  const [d, D, B] = [m[1], m[2], m[3]];
  return { innerDiameter: measureRange(d), ...(D ? { outerDiameter: measureRange(D) } : {}), ...(B ? { width: measureRange(B) } : {}) };
}

export function clampPageSize(value: number | undefined): number {
  if (!value || !Number.isFinite(value) || value < 1) return PRODUCT_PAGE_SIZE_DEFAULT;
  return Math.min(Math.floor(value), PRODUCT_PAGE_SIZE_MAX);
}

export function clampPage(value: number | undefined): number {
  if (!value || !Number.isFinite(value) || value < 1) return 1;
  return Math.floor(value);
}

export function hasActiveFilters(filters: ProductListFilters): boolean {
  return Boolean(
    filters.countryId ||
      filters.categoryId ||
      filters.subcategoryId ||
      filters.brandId ||
      filters.status ||
      filters.search?.trim(),
  );
}

export type StockAvailability = 'available' | 'low' | 'out';

/** Out at zero or below, low at or under the branch minimum (when there is one), otherwise available. */
export function stockAvailability(quantity: number, minStock: number | null): StockAvailability {
  if (quantity <= 0) return 'out';
  return minStock !== null && quantity <= minStock ? 'low' : 'available';
}

/** (price − cost) / price × 100 with one decimal ("40.0"); null without cost or with a price of 0. */
export function marginPercent(salePrice: string, cost: string | null): string | null {
  if (cost === null) return null;
  const price = Decimal.of(salePrice, 4);
  if (price.isZero()) return null;
  return price.sub(Decimal.of(cost, 4)).mul(100).div(price).round(1).toString();
}

export type AttributeKind = 'TEXT' | 'NUMBER' | 'ENUM' | 'BOOLEAN';

/** Creation step whose fields feed the sheet's "Dimensiones" card. */
export const SPEC_STEP_DIMENSIONS = 2;
/** Creation step whose fields feed the sheet's "Especificaciones técnicas" card. */
export const SPEC_STEP_SPECIFICATIONS = 3;

export interface ProductSpec {
  key: string;
  /** Creation step of the field (see SPEC_STEP_*). */
  step: number;
  label: string;
  type: AttributeKind;
  unit: string | null;
  value: string | number | boolean | null;
}

export interface ProductBranchStock {
  branchId: string;
  branchName: string;
  /** Names of the branch's warehouses, in code order. */
  warehouses: string[];
  quantity: number;
  minStock: number | null;
  maxStock: number | null;
  location: string | null;
  availability: StockAvailability;
}

export interface ProductActor {
  id: string;
  name: string;
}

/** Product sheet (IN-02a). `cost` and `marginPercent` are present only with `inventory.costs.view`. */
export interface ProductDetail {
  id: string;
  sku: string;
  manufacturerCode: string;
  name: string;
  unit: string;
  status: ProductStatus;
  /** True when the product has stock movements (see `ProductListItem.hasMovements`). */
  hasMovements: boolean;
  brand: ProductBrandSummary;
  country: ProductCountrySummary | null;
  category: { id: string; name: string; icon: string };
  subcategory: { id: string; name: string } | null;
  dimensions: (Measurement & { weight: string | null }) | null;
  specs: ProductSpec[];
  /** Read from `attributes` when present (Purchasing and Web define their real sources later). */
  extra: { tariffCode: string | null; supplierName: string | null; sectors: string | null };
  pricing: { salePrice: string; cost?: string | null; marginPercent?: string | null };
  totalStock: number;
  stockByBranch: ProductBranchStock[];
  photos: string[];
  datasheetUrl: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: ProductActor | null;
  updatedBy: ProductActor | null;
}

/**
 * Technical sheet of a product inside the POS (HU-VEN-04, VP-03e): `ProductDetail` without anything a cashier must not see
 * (cost, margin, audit actors, internal supplier) plus the stock in the register's warehouse and the product's equivalents.
 */
export interface PosProductSheet {
  product: Omit<ProductDetail, 'pricing' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt' | 'hasMovements' | 'extra'> & {
    /** Decimal string, scale 2. There is one price per company. */
    salePrice: string;
    /** Sectors the bearing is used in (comma separated on the product), as chips. */
    sectors: string[];
  };
  /** `quantity − reserved` in the warehouse of the cashier's register. */
  available: number;
  stockStatus: PosStockStatus;
  /** Most the cashier may add (`maxSellable`); `null` without a limit. */
  maxQuantity: number | null;
  warehouse: { id: string; name: string };
  /** Branch of the register, to highlight it in `product.stockByBranch`. */
  branchId: string;
  /** Approved, compatible equivalents, with or without stock (the sheet is for reference). Exact first. */
  equivalents: PosEquivalentItem[];
}

export type FieldIconName = 'barcode' | 'hash' | 'diameter' | 'ruler' | 'package' | 'currency' | 'percent' | 'calendar' | 'warehouse' | 'tag' | 'info' | 'check' | 'user';

export interface FieldIconInput {
  type: AttributeKind | 'CODE' | 'SKU' | 'MONEY' | 'PERCENT' | 'DATE' | 'LOCATION' | 'USER';
  unit?: string | null;
  key?: string;
}

/** Icon that tells the data type of a sheet field (HU-INV-03). */
export function fieldIconOf({ type, unit, key = '' }: FieldIconInput): FieldIconName {
  switch (type) {
    case 'CODE':
      return 'barcode';
    case 'SKU':
      return 'hash';
    case 'MONEY':
      return 'currency';
    case 'PERCENT':
      return 'percent';
    case 'DATE':
      return 'calendar';
    case 'LOCATION':
      return 'warehouse';
    case 'USER':
      return 'user';
    case 'ENUM':
      return 'tag';
    case 'BOOLEAN':
      return 'check';
    case 'TEXT':
      return 'info';
    case 'NUMBER':
      if (unit === 'kg') return 'package';
      if (unit === 'mm') return /diameter|radius/i.test(key) ? 'diameter' : 'ruler';
      return 'hash';
  }
}
