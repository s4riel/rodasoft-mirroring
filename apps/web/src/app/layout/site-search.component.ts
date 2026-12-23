import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { STORE_SEARCH_MAX_LENGTH, STORE_SUGGEST_MIN_LENGTH, storePartGlyph, type StoreProductCard, type StoreSuggestResponse } from '@rodasoft/domain';
import { SearchCommandComponent, type SearchCommandGroup, type SearchCommandOption } from '@rodasoft/ui';
import { catchError, map, of, startWith, switchMap, timer } from 'rxjs';
import { StoreApiClient } from '../data-access/store-api.client';
import { formatPrice, stockLabel } from '../pages/catalog/catalog-query';

/** Pause in typing before the API is asked. */
export const SUGGEST_DEBOUNCE_MS = 250;

type Suggestions = { state: 'idle' | 'loading' | 'failed' } | { state: 'ready'; data: StoreSuggestResponse };

/**
 * The store's search box (HU-WEB-18): the suggestions of the API under `rs-search-command`. A new keystroke drops the pending request;
 * Enter opens `/buscar?q=`, picking a row opens what it names.
 */
@Component({
  selector: 'rs-site-search',
  imports: [SearchCommandComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './site-search.component.html',
  styleUrl: './site-search.component.scss',
})
export class SiteSearchComponent {
  private readonly api = inject(StoreApiClient);
  private readonly router = inject(Router);
  private readonly command = viewChild.required(SearchCommandComponent);

  readonly placeholder = input('Busca por código, medida o marca…');
  /** Text already searched, to start the field with. */
  readonly query = input('');

  protected readonly maxLength = STORE_SEARCH_MAX_LENGTH;
  protected readonly value = linkedSignal(() => this.query());
  /** What the buyer typed; the starting text does not ask for suggestions. */
  private readonly typed = signal('');

  private readonly suggestions = toSignal(
    toObservable(this.typed).pipe(
      map((text) => text.trim()),
      switchMap((text) =>
        text.length < STORE_SUGGEST_MIN_LENGTH
          ? of<Suggestions>({ state: 'idle' })
          : timer(SUGGEST_DEBOUNCE_MS).pipe(
              switchMap(() => this.api.suggest(text)),
              map((data): Suggestions => ({ state: 'ready', data })),
              startWith<Suggestions>({ state: 'loading' }),
              catchError(() => of<Suggestions>({ state: 'failed' })),
            ),
      ),
      takeUntilDestroyed(),
    ),
    { initialValue: { state: 'idle' } as Suggestions },
  );

  /** The rows of the last answer stay while the next one loads, so the list does not blink. */
  protected readonly groups = linkedSignal<Suggestions, SearchCommandGroup[]>({
    source: () => this.suggestions(),
    computation: (now, before) => (now.state === 'ready' ? this.toGroups(now.data) : now.state === 'loading' ? (before?.value ?? []) : []),
  });

  protected readonly message = computed(() => {
    const now = this.suggestions();
    if (now.state === 'loading') return this.groups().length ? '' : 'Buscando…';
    if (now.state === 'failed') return 'No pudimos buscar. Presiona Enter para intentarlo otra vez.';
    if (now.state !== 'ready') return '';
    if (!this.groups().length) return 'Sin coincidencias. Presiona Enter para ver más opciones.';
    return now.data.correctedQuery ? `Mostrando resultados para «${now.data.correctedQuery}».` : '';
  });
  protected readonly announcement = computed(() => {
    const n = this.groups().reduce((sum, group) => sum + group.options.length, 0);
    return n === 1 ? '1 sugerencia' : n ? `${n} sugerencias` : '';
  });

  focus(): void {
    this.command().focus();
  }

  protected onTyped(text: string): void {
    this.value.set(text);
    this.typed.set(text);
  }

  protected search(q: string): void {
    void this.router.navigate(['/buscar'], { queryParams: { q } });
  }

  protected open(option: SearchCommandOption): void {
    const [kind, slug] = option.id.split(':');
    if (kind === 'brand') void this.router.navigate(['/productos'], { queryParams: { marca: slug } });
    else void this.router.navigate([kind === 'category' ? '/productos' : '/p', slug]);
  }

  private toGroups(data: StoreSuggestResponse): SearchCommandGroup[] {
    const count = (n: number) => (n === 1 ? '1 producto' : `${n.toLocaleString('es-BO')} productos`);
    const groups: SearchCommandGroup[] = [
      { label: 'Productos', options: data.products.map((card) => this.productOption('product', card)) },
      { label: 'Equivalentes', options: data.equivalents.map((card) => this.productOption('equivalent', card)) },
      { label: 'Categorías', options: data.categories.map((c) => ({ id: `category:${c.slug}`, title: c.name, subtitle: count(c.productCount), icon: 'inventory' as const })) },
      { label: 'Marcas', options: data.brands.map((b) => ({ id: `brand:${b.slug}`, title: b.name, subtitle: count(b.productCount), icon: 'inventory' as const })) },
    ];
    return groups.filter((group) => group.options.length);
  }

  private productOption(kind: 'product' | 'equivalent', card: StoreProductCard): SearchCommandOption {
    return {
      id: `${kind}:${card.slug}`,
      title: card.code,
      subtitle: `${card.brand.name} · ${card.name}`,
      meta: formatPrice(card.price),
      stock: { level: card.stock.level, label: stockLabel(card.stock) },
      photo: card.photo ? this.api.photoUrl(card.photo) : null,
      icon: 'bearing',
      glyph: storePartGlyph([card.category]),
    };
  }
}
