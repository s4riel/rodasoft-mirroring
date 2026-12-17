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
import { RS_FLOATING_LAYER } from '../select/floating-layer';
import { IconComponent } from '../icon/icon.component';

export type ModalVariant = 'confirmation' | 'form';
/**
 * `wide` is for dialogs that hold a table (the import preview). `medium` (600) and `large` (800) are the widths Figma draws
 * for the POS "Venta completada" and "Cobrar venta" dialogs (HU-VEN-07, 11); every other dialog keeps the default width.
 */
export type ModalSize = 'default' | 'medium' | 'large' | 'wide';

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
 * Modal dialog (Figma: Modal Variant=Confirmation|Form). `[(open)]` two-way.
 * Behaviour: focus moves in on open and is restored on close, Tab is trapped, ESC and backdrop click close
 * (backdrop can be disabled), body scroll is locked while open.
 * Slots: default = body, `[slot=footer]` = actions (right aligned). Title via `heading`.
 */
@Component({
  selector: 'rs-modal',
  imports: [IconComponent],
  providers: [{ provide: RS_FLOATING_LAYER, useValue: true }],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './modal.component.html',
  styleUrl: './modal.component.scss',
})
export class ModalComponent {
  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private previouslyFocused: HTMLElement | null = null;
  private previousOverflow: string | null = null;
  private wasOpen = false;

  protected readonly titleId = `rs-modal-title-${nextId++}`;

  readonly open = model(false);
  readonly variant = input<ModalVariant>('confirmation');
  readonly size = input<ModalSize>('default');
  readonly heading = input<string>('');
  /** Accessible name when there is no `heading`. */
  readonly label = input<string>('');
  readonly closeLabel = input<string>('Close');
  readonly closeOnBackdrop = input(true);
  /** ESC closes the modal; turn it off while an action is in flight so the request is not left without its dialog. */
  readonly closeOnEscape = input(true);
  /** Emits after the modal closes (ESC, backdrop, close button or `open` set to false). */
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

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      if (this.closeOnEscape()) this.close();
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
    if (event.shiftKey && (active === first || active === panel)) {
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
        // Prefer the first field/action in the body; fall back to the panel itself.
        const target =
          panel.querySelector('.body')?.querySelector<HTMLElement>(FOCUSABLE) ??
          panel.querySelector<HTMLElement>(FOCUSABLE) ??
          panel;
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
