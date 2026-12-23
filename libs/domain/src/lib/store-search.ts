/** Smart search of the online store (HU-WEB-18, HU-WEB-05): the query parser and the public contracts of `/store/search`. */
import { type StoreDimensions, type StoreProductCard } from './store';

/** Longest `q` the API accepts. */
export const STORE_SEARCH_MAX_LENGTH = 80;
/** Shortest text the autocomplete asks the API about: a trigram index cannot serve two characters. */
export const STORE_SUGGEST_MIN_LENGTH = 3;
export const STORE_SEARCH_PAGE_SIZE = 24;
const MAX_WORDS = 8;

/** Lowercase, without accents, single spaces: how both the query and the catalog texts are compared. */
export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** A code without dashes, spaces or any separator: `6205-2RS` and `6205 2rs` are both `62052rs`. */
export function compactSearchCode(text: string): string {
  return normalizeSearchText(text).replace(/[^a-z0-9]+/g, '');
}

/** The words of a text (letters and digits only, so they never carry SQL `LIKE` wildcards). */
export function searchWords(text: string): string[] {
  return normalizeSearchText(text)
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .slice(0, MAX_WORDS);
}

/** Measures in mm typed by the buyer; only the ones typed are present. */
export interface StoreSearchSize {
  d: number;
  D: number;
  B?: number;
}

export interface ParsedStoreSearch {
  /** the query, normalized */
  text: string;
  /** the whole query without separators, to match codes; empty when it is only a size written with spaces */
  code: string;
  /** every word of the query; empty when it is only a size written with spaces */
  words: string[];
  size: StoreSearchSize | null;
  /** the words left after taking the size out ("rodamiento 25x52x15" → ["rodamiento"]) */
  restWords: string[];
}

const NUM = String.raw`(\d{1,5}(?:[.,]\d{1,3})?)`;
const BY = String.raw`\s*[x×*]\s*`;
/** `25x52x15`, `25 x 52`, `25,4*52*15 mm`, anywhere in the text. */
const SIZE_BY = new RegExp(String.raw`(?<![a-z0-9.,])${NUM}${BY}${NUM}(?:${BY}${NUM})?(?:\s*mm)?(?![a-z0-9]|[.,]\d)`);
/** `25 52 15`: three numbers and nothing else, so a code followed by a number is never read as a size. */
const SIZE_SPACED = new RegExp(String.raw`^${NUM} ${NUM} ${NUM}(?: ?mm)?$`);

const millimetres = (value: string) => Number(value.replace(',', '.'));

export function parseStoreSearch(query: string): ParsedStoreSearch {
  const text = normalizeSearchText(query.slice(0, STORE_SEARCH_MAX_LENGTH));
  const spaced = SIZE_SPACED.exec(text);
  const match = spaced ?? SIZE_BY.exec(text);
  const size: StoreSearchSize | null = match
    ? {
        d: millimetres(match[1]),
        D: millimetres(match[2]),
        ...(match[3] ? { B: millimetres(match[3]) } : {}),
      }
    : null;
  if (spaced) return { text, code: '', words: [], size, restWords: [] };
  return {
    text,
    code: compactSearchCode(text),
    words: searchWords(text),
    size,
    restWords: match ? searchWords(text.replace(match[0], ' ')) : [],
  };
}

// ---- forgiving search: only used when the query as typed finds no product

/** Which seals a plain word asks for. */
export type StoreSealKind = 'rubber' | 'metal' | 'closed' | 'open';

/** The query rewritten so that the catalog can answer it. */
export interface RelaxedStoreSearch {
  /** words that must match, synonyms already replaced */
  words: string[];
  size: StoreSearchSize | null;
  seal: StoreSealKind | null;
  /** one measure in mm, compared with d, D and B */
  measure: number | null;
}

/** Regional and everyday names, each mapped to the word the catalog uses. */
export const STORE_SEARCH_SYNONYMS: Readonly<Record<string, string>> = {
  // bearing
  ruleman: 'rodamiento',
  rulemanes: 'rodamiento',
  ruliman: 'rodamiento',
  rulimanes: 'rodamiento',
  rodaje: 'rodamiento',
  rodajes: 'rodamiento',
  balinera: 'rodamiento',
  balineras: 'rodamiento',
  rolinera: 'rodamiento',
  rolineras: 'rodamiento',
  cojinete: 'rodamiento',
  cojinetes: 'rodamiento',
  // the catalog names the product in the singular
  rodamientos: 'rodamiento',
  retenes: 'reten',
  correas: 'correa',
  grasas: 'grasa',
  cadenas: 'cadena',
  poleas: 'polea',
  // belts and sprockets
  banda: 'correa',
  bandas: 'correa',
  faja: 'correa',
  fajas: 'correa',
  sprocket: 'pinon',
  catalina: 'pinon',
  pinones: 'pinon',
};

/** Words that carry nothing to look for. */
const FILLER_WORDS = new Set(['de', 'del', 'para', 'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'mi', 'por', 'en', 'busco', 'necesito', 'quiero', 'precio']);

/** Phrases for seals, most specific first; each is matched on whole words and taken out of the text. */
const SEAL_PHRASES: readonly (readonly [RegExp, StoreSealKind])[] = [
  [/\b(?:con )?(?:tapas?|sellos?) (?:de )?(?:goma|caucho|jebe)\b|\bcon (?:goma|caucho|jebe)s?\b/, 'rubber'],
  [/\b(?:con )?(?:tapas?|sellos?) (?:de )?(?:metal|lata|acero|fierro)\b|\b(?:con )?(?:tapas?|sellos?) metalicas?\b/, 'metal'],
  [/\bblindad[oa]s?\b|\bblindaje\b/, 'metal'],
  [/\bsin (?:tapas?|sellos?)\b|\babiert[oa]s?\b/, 'open'],
  [/\bsellad[oa]s?\b|\bcon sellos?\b/, 'rubber'],
  [/\bcon tapas?\b|\btapad[oa]s?\b/, 'closed'],
];

/** `25 mm`, `25mm`, `25,4 milimetros`: a number with its unit, on its own. */
const SINGLE_MEASURE = /(?<![a-z0-9.,x*-])(\d{1,4}(?:[.,]\d{1,3})?) ?(?:mm|milimetros?)(?![a-z0-9])/;

/**
 * Rewrites a query with synonyms, seal words, one measure and filler words taken into account. Returns null when nothing would change
 * or nothing is left to look for.
 */
export function relaxStoreSearch(query: string): RelaxedStoreSearch | null {
  const parsed = parseStoreSearch(query);
  let text = parsed.text;
  let seal: StoreSealKind | null = null;
  for (const [pattern, kind] of SEAL_PHRASES) {
    if (!pattern.test(text)) continue;
    seal = kind;
    text = text.replace(pattern, ' ');
    break;
  }
  let measure: number | null = null;
  if (!parsed.size) {
    const match = SINGLE_MEASURE.exec(text);
    if (match) {
      measure = millimetres(match[1]);
      text = text.replace(match[0], ' ');
    }
  } else {
    // the size is matched apart, so its numbers are not words
    text = parsed.restWords.join(' ');
  }
  const typed = searchWords(text);
  const words = typed.filter((w) => !FILLER_WORDS.has(w)).map((w) => (Object.hasOwn(STORE_SEARCH_SYNONYMS, w) ? STORE_SEARCH_SYNONYMS[w] : w));
  const changed = seal !== null || measure !== null || words.join(' ') !== (parsed.size ? parsed.restWords : parsed.words).join(' ');
  if (!changed || (!words.length && !seal && measure === null && !parsed.size)) return null;
  return { words, size: parsed.size, seal, measure };
}

const SEAL_LABELS: Record<StoreSealKind, string> = {
  rubber: 'con tapas de goma (2RS / DDU)',
  metal: 'con tapas metálicas (2Z / ZZ)',
  closed: 'con tapas (2RS o 2Z)',
  open: 'sin tapas (abierto)',
};

const spanishNumber = (value: number) => String(value).replace('.', ',');

/** What "Mostrando resultados para …" says. */
export function describeStoreSearch(search: RelaxedStoreSearch): string {
  const size = search.size ? [search.size.d, search.size.D, search.size.B].filter((n) => n !== undefined).map(spanishNumber).join(' × ') + ' mm' : '';
  return [search.words.join(' '), size, search.seal ? SEAL_LABELS[search.seal] : '', search.measure !== null ? `medida de ${spanishNumber(search.measure)} mm` : '']
    .filter(Boolean)
    .join(' ');
}

/** A word worth correcting: letters only (a code is never guessed) and long enough for trigrams to mean something. */
export const isCorrectableWord = (word: string): boolean => /^[a-z]{5,}$/.test(word);

/** How an equivalent differs from the searched product, from public data only. */
export interface StoreEquivalentDifference {
  key: 'brand' | 'd' | 'D' | 'B';
  /** value on the searched product; null when it has none */
  source: string | null;
  /** value on the equivalent; null when it has none */
  other: string | null;
}

interface Comparable {
  brand: { name: string };
  dimensions: StoreDimensions | null;
}

const MEASURES = ['d', 'D', 'B'] as const;

/** Both products have the measure and it is not the same. */
export function storeMeasuresConflict(source: StoreDimensions | null, other: StoreDimensions | null): boolean {
  return MEASURES.some((key) => {
    const a = source?.[key] ?? null;
    const b = other?.[key] ?? null;
    return a !== null && b !== null && a !== b;
  });
}

export function storeEquivalentDifferences(source: Comparable, other: Comparable): StoreEquivalentDifference[] {
  const differences: StoreEquivalentDifference[] = [];
  if (source.brand.name !== other.brand.name) differences.push({ key: 'brand', source: source.brand.name, other: other.brand.name });
  for (const key of MEASURES) {
    const a = source.dimensions?.[key] ?? null;
    const b = other.dimensions?.[key] ?? null;
    if (a !== b) differences.push({ key, source: a === null ? null : String(a), other: b === null ? null : String(b) });
  }
  return differences;
}

export interface StoreEquivalent {
  product: StoreProductCard;
  /** replaces the product but is not a technical equivalent */
  substitute: boolean;
  /** null when the searched product is not public, so there is nothing to compare with */
  differences: StoreEquivalentDifference[] | null;
}

export interface StoreEquivalentGroup {
  /** code of the searched product; for one that is not public, the text the buyer typed */
  code: string;
  /** the searched product when it is public */
  source: StoreProductCard | null;
  /** with stock first */
  items: StoreEquivalent[];
}

export interface StoreSearchTerm {
  slug: string;
  name: string;
  productCount: number;
}

export interface StoreSearchNews {
  slug: string;
  title: string;
  summary: string;
}

/** `GET /store/search?q&page`. Everything but `products` comes only with page 1. */
export interface StoreSearchResponse {
  query: string;
  products: StoreProductCard[];
  total: number;
  /** set when the query as typed found no product and these results answer a rewritten one */
  correctedQuery?: string;
  page: number;
  pageSize: number;
  pageCount: number;
  equivalents: StoreEquivalentGroup[];
  categories: StoreSearchTerm[];
  brands: StoreSearchTerm[];
  news: StoreSearchNews[];
}

/** `GET /store/search/suggest?q`: the short list of the autocomplete. */
export interface StoreSuggestResponse {
  query: string;
  correctedQuery?: string;
  products: StoreProductCard[];
  equivalents: StoreProductCard[];
  categories: StoreSearchTerm[];
  brands: StoreSearchTerm[];
}
