import { HttpEvent } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';

/** How long a catalog answer is reused before it is asked again. */
export const CATALOG_TTL_MS = 5 * 60_000;

/**
 * Reference data that every screen asks for again (brands, categories, branches, warehouses, accounts, countries).
 * `match` selects the GET urls (path without query); a successful write under any `invalidatedBy` prefix drops the
 * entries of that rule, so an edit is visible right away on the next read.
 */
export interface CatalogRule {
  name: string;
  match: RegExp;
  invalidatedBy: readonly string[];
}

export const CATALOG_RULES: readonly CatalogRule[] = [
  { name: 'filter-options', match: /^\/api\/v1\/inventory\/filter-options$/, invalidatedBy: ['/api/v1/inventory/'] },
  { name: 'branches', match: /^\/api\/v1\/settings\/branches$/, invalidatedBy: ['/api/v1/settings/branches'] },
  { name: 'warehouses', match: /^\/api\/v1\/inventory\/(warehouses|transfers\/warehouses)$/, invalidatedBy: ['/api/v1/inventory/warehouses', '/api/v1/settings/branches'] },
  { name: 'accounts', match: /^\/api\/v1\/accounting\/accounts$/, invalidatedBy: ['/api/v1/accounting/accounts'] },
  { name: 'supplier-countries', match: /^\/api\/v1\/purchasing\/suppliers\/countries$/, invalidatedBy: ['/api/v1/purchasing/suppliers'] },
  { name: 'import-branches', match: /^\/api\/v1\/purchasing\/imports\/branches$/, invalidatedBy: ['/api/v1/settings/branches'] },
  { name: 'pos-categories', match: /^\/api\/v1\/sales\/pos\/categories$/, invalidatedBy: ['/api/v1/inventory/'] },
];

interface Entry {
  rule: string;
  at: number;
  response$: Observable<HttpEvent<unknown>>;
}

/**
 * Shared, short-lived cache of catalog GETs (see `catalogCacheInterceptor`). Concurrent identical requests share one
 * network call; failed requests are never kept. It is cleared on sign-in/out and when the company changes.
 */
@Injectable({ providedIn: 'root' })
export class CatalogCache {
  private readonly entries = new Map<string, Entry>();

  ruleFor(path: string): CatalogRule | null {
    return CATALOG_RULES.find((rule) => rule.match.test(path)) ?? null;
  }

  get(key: string, now = Date.now()): Observable<HttpEvent<unknown>> | null {
    const hit = this.entries.get(key);
    if (!hit) return null;
    if (now - hit.at > CATALOG_TTL_MS) {
      this.entries.delete(key);
      return null;
    }
    return hit.response$;
  }

  set(key: string, rule: CatalogRule, response$: Observable<HttpEvent<unknown>>, now = Date.now()): void {
    this.entries.set(key, { rule: rule.name, at: now, response$ });
  }

  drop(key: string): void {
    this.entries.delete(key);
  }

  /** A write to `path` succeeded: forget every catalog that depends on it. */
  invalidateForWrite(path: string): void {
    const affected = new Set(CATALOG_RULES.filter((rule) => rule.invalidatedBy.some((prefix) => path.startsWith(prefix))).map((rule) => rule.name));
    if (affected.size === 0) return;
    for (const [key, entry] of this.entries) if (affected.has(entry.rule)) this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}
