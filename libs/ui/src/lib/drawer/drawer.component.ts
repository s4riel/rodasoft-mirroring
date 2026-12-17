import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { IconButtonComponent } from '../icon-button/icon-button.component';
import { RS_FLOATING_LAYER } from '../select/floating-layer';
import { IconComponent } from '../icon/icon.component';

export type DrawerSize = 'default' | 'wide';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

let nextId = 0;

/**
 * Side panel for a quick look at a record without leaving the screen (a voucher opened from the ledger, HU-CON-05). `[(open)]` two-way.
 * Behaviour: it slides in from the right, focus moves in on open and is restored on close, Tab is trapped, ESC, the close button and a click on the
 * backdrop close it, and the page behind does not scroll. Slots: default = body, `[slot=footer]` = actions. Title via `heading`.
 */
@Component({
  selector: 'rs-drawer',
  imports: [IconButtonComponent, IconComponent],
  providers: [{ provide: RS_FLOATING_LAYER, useValue: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './drawer.component.html',
  styleUrl: './drawer.component.scss',
})
export class DrawerComponent {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private previouslyFocused: HTMLElement | null = null;
  private previousOverflow: string | null = null;
  private wasOpen = false;

  protected readonly titleId = `rs-drawer-title-${nextId++}`;

  readonly open = model(false);
  readonly size = input<DrawerSize>('default');
  readonly heading = input<string>('');
  /** Accessible name when there is no `heading`. */
  readonly label = input<string>('');
  readonly closeLabel = input<string>('Cerrar');
  readonly closeOnBackdrop = input(true);
  /** Emits after the drawer closes (ESC, backdrop, close button or `open` set to false). */
  readonly closed = output<void>();

  constructor() {
    effect(() => {
      if (this.open()) {
        this.onOpened();
      } else {
        this.onClosed();
      }
    });
    inject(DestroyRef).onDestroy(() => this.unlockScroll());
  }

  close(): void {
    if (this.open()) {
      this.open.set(false);
    }
  }

  protected onBackdrop(event: MouseEvent): void {
    if (this.closeOnBackdrop() && event.target === event.currentTarget) {
      this.close();
    }
  }

  /** Listens on the document, so ESC and Tab work even when focus was lost to the page behind (a click on plain text, a swapped body). */
  protected onKeydown(event: KeyboardEvent): void {
    if (!this.open()) {
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }
    const panel = this.panel()?.nativeElement;
    if (!panel) {
      return;
    }
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) {
      event.preventDefault();
      panel.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = this.document.activeElement;
    if (!panel.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private onOpened(): void {
    this.wasOpen = true;
    const active = this.document.activeElement;
    this.previouslyFocused = active instanceof HTMLElement ? active : null;
    this.lockScroll();
    afterNextRender(
      () => {
        const panel = this.panel()?.nativeElement;
        if (!panel || !this.open()) {
          return;
        }
        // the first action of the body, or the close button, or the panel itself
        const target = panel.querySelector('.body')?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel;
        target.focus();
      },
      { injector: this.injector },
    );
  }

  private onClosed(): void {
    if (!this.wasOpen) {
      return;
    }
    this.wasOpen = false;
    const target = this.previouslyFocused;
    this.previouslyFocused = null;
    this.unlockScroll();
    target?.focus();
    this.closed.emit();
  }

  private lockScroll(): void {
    const body = this.document.body;
    if (this.previousOverflow === null) {
      this.previousOverflow = body.style.overflow;
      body.style.overflow = 'hidden';
    }
  }

  private unlockScroll(): void {
    if (this.previousOverflow !== null) {
      this.document.body.style.overflow = this.previousOverflow;
      this.previousOverflow = null;
    }
  }
}
