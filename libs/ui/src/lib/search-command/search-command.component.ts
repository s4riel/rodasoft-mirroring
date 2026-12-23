import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, linkedSignal, model, output, signal, viewChild } from '@angular/core';
import type { StorePartGlyph } from '@rodasoft/domain';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';
import { PartGlyphComponent } from '../part-glyph/part-glyph.component';
import { PhotoErrorDirective } from '../photo-error/photo-error.directive';
import { SearchBarComponent } from '../search-bar/search-bar.component';
import { StockBadgeComponent, type StockBadgeLevel } from '../stock-badge/stock-badge.component';

export interface SearchCommandOption {
  /** unique among all the options */
  id: string;
  title: string;
  subtitle?: string;
  /** shown at the end of the row, e.g. the price */
  meta?: string;
  stock?: { level: StockBadgeLevel; label: string };
  /** photo URL; without one (or when it fails to load) `icon` stands in; leave both out for a text-only row */
  photo?: string | null;
  icon?: IconName;
  /** family of a product without photo; other than a bearing, its drawing replaces `icon` */
  glyph?: StorePartGlyph;
}

export interface SearchCommandGroup {
  label: string;
  options: SearchCommandOption[];
}

let nextId = 0;

/**
 * Search bar with suggestions (combobox + listbox): `rs-search-bar` with a grouped list under it. Focus stays in the field; arrows move
 * the highlight, Enter picks the highlighted row (or submits the text when none is), Escape closes the list and then clears the field.
 * It only draws what the host gives it: the host fetches, debounces and navigates. All texts come from the host.
 */
@Component({
  selector: 'rs-search-command',
  imports: [PartGlyphComponent, SearchBarComponent, IconComponent, PhotoErrorDirective, StockBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.open]': 'showPanel()',
    '(keydown)': 'onKey($event)',
    '(input)': 'open.set(true)',
    '(focusin)': 'onFocusIn()',
    '(focusout)': 'onFocusOut($event)',
  },
  templateUrl: './search-command.component.html',
  styleUrl: './search-command.component.scss',
})
export class SearchCommandComponent {
  readonly label = input('');
  readonly placeholder = input('');
  readonly submitLabel = input('');
  readonly maxLength = input<number | null>(null);
  /** Accessible name of the list of suggestions. */
  readonly listLabel = input.required<string>();
  readonly groups = input<SearchCommandGroup[]>([]);
  /** Line under the list when there is something to say ("Buscando…", "Sin coincidencias"); also announced to screen readers. */
  readonly message = input('');
  /** Announcement for screen readers when rows arrive ("5 sugerencias"). */
  readonly announcement = input('');
  readonly value = model('');
  /** The text was submitted (Enter with no highlighted row, or the button). */
  readonly submitted = output<string>();
  readonly picked = output<SearchCommandOption>();

  protected readonly listboxId = `rs-search-command-${nextId++}`;
  protected readonly open = signal(false);
  protected readonly failedPhotos = signal<ReadonlySet<string>>(new Set());
  private readonly bar = viewChild.required(SearchBarComponent);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Set while the component itself moves the focus, so it does not reopen the list. */
  private silentFocus = false;

  private readonly options = computed(() => this.groups().flatMap((group) => group.options));
  /** Index of the highlighted option among all of them; -1 is the field itself. New results start at the field. */
  private readonly active = linkedSignal({ source: this.options, computation: () => -1 });
  protected readonly activeOption = computed(() => this.options()[this.active()] ?? null);
  protected readonly expanded = computed(() => this.open() && this.options().length > 0);
  protected readonly showPanel = computed(() => this.open() && (this.options().length > 0 || !!this.message()));
  protected readonly activeId = computed(() => {
    const option = this.activeOption();
    return this.expanded() && option ? this.optionId(option) : null;
  });

  focus(): void {
    this.silentFocus = true;
    this.bar().focus();
    this.silentFocus = false;
  }

  protected photoFailed(src: string): void {
    this.failedPhotos.update((set) => new Set(set).add(src));
  }

  protected optionId(option: SearchCommandOption): string {
    return `${this.listboxId}-${option.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  }

  /** A closed list forgets the highlight, so reopening starts at the field. */
  private close(): void {
    this.open.set(false);
    this.active.set(-1);
  }

  protected pick(option: SearchCommandOption): void {
    this.close();
    this.picked.emit(option);
  }

  protected submit(text: string): void {
    this.close();
    this.submitted.emit(text);
  }

  protected onFocusIn(): void {
    if (!this.silentFocus) this.open.set(true);
  }

  protected onFocusOut(event: FocusEvent): void {
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) this.close();
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        return this.move(1);
      case 'ArrowUp':
        event.preventDefault();
        return this.move(-1);
      case 'Enter': {
        const option = this.expanded() ? this.activeOption() : null;
        // only from the field: the submit button keeps its own Enter
        if (option && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          this.pick(option);
        }
        return;
      }
      case 'Escape':
        event.preventDefault();
        if (this.showPanel()) this.close();
        else this.value.set('');
        return;
    }
  }

  private move(step: 1 | -1): void {
    if (!this.expanded()) return this.open.set(true);
    // the field is one more stop of the cycle, at position 0
    const stops = this.options().length + 1;
    this.active.set(((this.active() + 1 + step + stops) % stops) - 1);
    const id = this.activeId();
    if (id) this.host.nativeElement.querySelector(`#${id}`)?.scrollIntoView?.({ block: 'nearest' });
  }
}
