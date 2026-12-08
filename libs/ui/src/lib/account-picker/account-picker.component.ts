import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  forwardRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { IconComponent } from '../icon/icon.component';

/** An account the picker can offer. `postable: false` or `inactive` accounts are only shown when `postableOnly` is off. */
export interface AccountPickerOption {
  id: string;
  code: string;
  name: string;
  postable?: boolean;
  inactive?: boolean;
}

let nextPickerId = 0;
/** The sizes of the floating menu come from the design tokens (read once opened, so a theme change is followed), never from literals. */
const tokenPx = (view: Window | null, name: string): number => {
  if (!view) return 0;
  const value = Number.parseFloat(view.getComputedStyle(view.document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
};
const MAX_RESULTS = 100;

const fold = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/**
 * Not in Figma yet (add to the Design System): chooses a chart account by typing its code or part of its name; each option reads `code · name`.
 * `rs-select` has no search and no code column, and a chart has hundreds of accounts. Value = the account id (ControlValueAccessor).
 * With `postableOnly` (the default) only active accounts that accept entries are offered, which is what a voucher line or a mapping needs.
 * The field is a real text input with `role="combobox"` (`aria-expanded`, `aria-controls`, `aria-activedescendant`) and the options are a `listbox`; focus never leaves the
 * input. Typing filters; ArrowDown/ArrowUp, Home/End move, Enter chooses, Escape closes, Tab closes and moves on. The list is fixed to the viewport so a table cannot clip it.
 */
@Component({
  selector: 'rs-account-picker',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => AccountPickerComponent), multi: true }],
  host: { '(document:click)': 'onDocumentClick($event)', '[class.has-clear]': 'clearLabel() && selected() && !isDisabled()' },
  templateUrl: './account-picker.component.html',
  styleUrl: './account-picker.component.scss',
})
export class AccountPickerComponent implements ControlValueAccessor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  readonly accounts = input<readonly AccountPickerOption[]>([]);
  readonly postableOnly = input(true, { transform: booleanAttribute });
  readonly placeholder = input('');
  readonly searchPlaceholder = input('');
  /** Message of an empty result. */
  readonly emptyLabel = input('');
  /** Accessible name of the clear button; the button only shows when it is given. */
  readonly clearLabel = input('');
  readonly invalid = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly inputId = input<string>(`rs-account-picker-${nextPickerId++}`);
  readonly ariaLabel = input('');

  protected readonly listId = `rs-account-picker-list-${nextPickerId++}`;
  protected readonly value = signal<string | null>(null);
  protected readonly open = signal(false);
  protected readonly query = signal('');
  protected readonly activeIndex = signal(0);
  protected readonly menuStyle = signal<Record<string, string>>({});
  private readonly cvaDisabled = signal(false);
  protected readonly isDisabled = computed(() => this.disabled() || this.cvaDisabled());

  protected readonly selected = computed(() => this.accounts().find((account) => account.id === this.value()) ?? null);
  private readonly selectedText = computed(() => {
    const account = this.selected();
    return account ? `${account.code} · ${account.name}` : '';
  });
  /** Closed, the input reads the chosen account; open, it reads what is being typed. */
  protected readonly shownText = computed(() => (this.open() ? this.query() : this.selectedText()));
  /** Open, the chosen account stays visible as the placeholder while the text is empty. */
  protected readonly shownPlaceholder = computed(() => (this.open() ? this.selectedText() || this.searchPlaceholder() : this.placeholder()));

  /** The accounts that match what was typed, within what the picker may offer. */
  protected readonly results = computed(() => {
    const text = fold(this.query().trim());
    const only = this.postableOnly();
    const matches = this.accounts().filter((account) => {
      if (only && (account.postable === false || account.inactive)) return false;
      return text === '' || account.code.startsWith(text) || fold(account.name).includes(text) || fold(`${account.code} ${account.name}`).includes(text);
    });
    return matches.slice(0, MAX_RESULTS);
  });

  private onChange: (value: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;
  private stopFollowing: () => void = () => undefined;

  protected optionId(index: number): string {
    return `${this.listId}-opt-${index}`;
  }

  // ── ControlValueAccessor ──
  writeValue(value: string | null): void {
    this.value.set(value ?? null);
  }
  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(isDisabled: boolean): void {
    this.cvaDisabled.set(isDisabled);
    if (isDisabled) this.close();
  }

  protected show(keepQuery = false): void {
    if (this.isDisabled() || this.open()) return;
    if (!keepQuery) this.query.set('');
    const selected = this.results().findIndex((account) => account.id === this.value());
    this.activeIndex.set(Math.max(selected, 0));
    this.placeMenu();
    this.open.set(true);
  }

  private close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.stopFollowing();
    this.onTouched();
  }

  /** Fixes the menu next to the field and keeps it there while the page scrolls or resizes; it closes once the field is out of sight. */
  private placeMenu(): void {
    const view = this.host.nativeElement.ownerDocument.defaultView;
    this.positionMenu();
    const onMove = (event: Event) => {
      if (event.target instanceof Node && this.host.nativeElement.contains(event.target)) return;
      const rect = this.host.nativeElement.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > (view?.innerHeight ?? 0)) this.close();
      else this.positionMenu();
    };
    view?.addEventListener('scroll', onMove, true);
    view?.addEventListener('resize', onMove);
    this.stopFollowing = () => {
      view?.removeEventListener('scroll', onMove, true);
      view?.removeEventListener('resize', onMove);
      this.stopFollowing = () => undefined;
    };
  }

  private positionMenu(): void {
    const rect = this.host.nativeElement.getBoundingClientRect();
    const view = this.host.nativeElement.ownerDocument.defaultView;
    const height = view?.innerHeight ?? 0;
    const margin = tokenPx(view, '--space-2');
    const gap = tokenPx(view, '--space-1');
    const maxHeight = tokenPx(view, '--size-card-lg');
    const below = height - rect.bottom - margin;
    const above = rect.top - margin;
    const wanted = Math.min(maxHeight, tokenPx(view, '--space-6') + this.results().length * tokenPx(view, '--size-control-sm'));
    const openUp = below < wanted && above > below;
    // the minimum width and the height cap are in the stylesheet (the same tokens); only what depends on the field's place is set here
    this.menuStyle.set({
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      '--_available': `${Math.max(openUp ? above : below, 0)}px`,
      ...(openUp ? { bottom: `${height - rect.top + gap}px` } : { top: `${rect.bottom + gap}px` }),
    });
  }

  protected onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close();
  }

  /** Entering the field selects the text, so typing replaces the chosen account instead of appending to it. */
  protected onFocus(): void {
    if (!this.open()) this.field()?.nativeElement.select();
  }

  protected onInput(text: string): void {
    if (!this.open()) {
      this.query.set('');
      this.show(true);
    }
    this.query.set(text);
    this.activeIndex.set(0);
    this.positionMenu();
  }

  protected choose(index: number): void {
    const account = this.results()[index];
    if (!account) return;
    this.value.set(account.id);
    this.onChange(account.id);
    this.close();
    this.field()?.nativeElement.focus();
  }

  protected clear(event: Event): void {
    event.stopPropagation();
    this.value.set(null);
    this.onChange(null);
    this.field()?.nativeElement.focus();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.isDisabled()) return;
    if (!this.open()) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.show();
      }
      return;
    }
    const last = this.results().length - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.moveActive(Math.min(this.activeIndex() + 1, last));
        return;
      case 'ArrowUp':
        event.preventDefault();
        this.moveActive(Math.max(this.activeIndex() - 1, 0));
        return;
      case 'Home':
        event.preventDefault();
        this.moveActive(0);
        return;
      case 'End':
        event.preventDefault();
        this.moveActive(Math.max(last, 0));
        return;
      case 'Enter':
        event.preventDefault();
        this.choose(this.activeIndex());
        return;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      case 'Tab':
        this.close();
        return;
    }
  }

  private moveActive(index: number): void {
    this.activeIndex.set(index);
    this.host.nativeElement.ownerDocument.getElementById(this.optionId(index))?.scrollIntoView?.({ block: 'nearest' });
  }
}
