import { booleanAttribute, ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';

export interface SectionNavItem {
  key: string;
  label: string;
  route: string;
}

export interface SectionNavGroup {
  key: string;
  /** Group heading (an area: "Ventas", "Inventario"). */
  label: string;
  icon?: IconName;
  items: readonly SectionNavItem[];
}

/** Lower case without accents, so "rotacion" finds "Rotación". */
const fold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Vertical navigation of a section with many pages in groups (Reportes: areas and their reports): every page one click away, the
 * current one marked. From `lg` it is a column beside the content (the page places it, left or right); below it collapses into a button that names the current page and
 * opens the list. With `searchable`, a field filters the pages by name.
 *
 *   <rs-section-nav [groups]="groups" label="Reportes" searchable />
 */
@Component({
  selector: 'rs-section-nav',
  imports: [IconComponent, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.open]': 'open()' },
  templateUrl: './section-nav.component.html',
  styleUrl: './section-nav.component.scss',
})
export class SectionNavComponent {
  readonly groups = input.required<readonly SectionNavGroup[]>();
  /** Accessible name of the navigation landmark, also the title above the list. */
  readonly label = input('');
  readonly searchable = input(false, { transform: booleanAttribute });
  readonly searchPlaceholder = input('Buscar');

  protected readonly query = signal('');
  /** Narrow screens: whether the list is unfolded. */
  protected readonly open = signal(false);
  private readonly url = signal('');

  protected readonly shown = computed(() => {
    const q = fold(this.query().trim());
    if (!q) return this.groups();
    return this.groups()
      .map((group) => ({ ...group, items: fold(group.label).includes(q) ? group.items : group.items.filter((item) => fold(item.label).includes(q)) }))
      .filter((group) => group.items.length > 0);
  });

  /** "Inventario · Stock valorizado", for the collapsed button. */
  protected readonly current = computed(() => {
    const url = this.url();
    for (const group of this.groups()) {
      const item = group.items.find((i) => url === i.route || url.startsWith(`${i.route}/`) || url.startsWith(`${i.route}?`));
      if (item) return group.items.length === 1 && item.label === group.label ? item.label : `${group.label} · ${item.label}`;
    }
    return this.label();
  });

  constructor() {
    const router = inject(Router);
    this.url.set(router.url);
    const sub = router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      this.url.set(e.urlAfterRedirects);
      this.open.set(false);
    });
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  protected toggle(): void {
    this.open.update((v) => !v);
  }

  protected search(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
}
