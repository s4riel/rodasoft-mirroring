import { afterNextRender, ChangeDetectionStrategy, Component, effect, ElementRef, HostListener, inject, Injector, input, output, signal } from '@angular/core';
import { IconComponent } from '../icon/icon.component';
import { RowMenuComponent, type RowMenuItem } from '../row-menu/row-menu.component';

/** Distance between the button and the menu, and the margin the menu keeps from the edges of the viewport (space-2). */
const GAP = 8;

/** Where the open menu sits, in viewport coordinates: its right edge lines up with the button's. */
interface MenuPosition {
  right: number;
  top: number | null;
  bottom: number | null;
}

/**
 * Figma: RowAction (39:4451) with its RowMenu. The round three-dots button at the end of a table row; it opens the menu of
 * the row's actions and emits the key of the chosen one. The parent decides which items the user may see, and the
 * accessible name (`label`, e.g. "Acciones de TR-000123"). The menu is drawn `position: fixed` from the button's rectangle,
 * so the scroll container of a table never clips it nor grows a scrollbar: it is right-aligned with the button and opens
 * upward when there is no room below. Escape, a click outside, a scroll and a resize close it.
 */
@Component({
  selector: 'rs-row-action',
  imports: [IconComponent, RowMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './row-action.component.html',
  styleUrl: './row-action.component.scss',
})
export class RowActionComponent {
  readonly items = input.required<readonly RowMenuItem[]>();
  /** Accessible name of the button. */
  readonly label = input.required<string>();
  /** Emits the `key` of the chosen menu item. */
  readonly selected = output<string>();

  protected readonly open = signal(false);
  /** `null` while the menu is being measured: it is drawn but invisible, so it never flashes in the wrong place. */
  protected readonly position = signal<MenuPosition | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor() {
    // while the menu is open, anything that moves the button under it closes it
    effect((onCleanup) => {
      if (!this.open()) return;
      const close = (event: Event) => {
        // the menu itself may scroll when it is taller than the screen
        if (event.target instanceof Node && this.host.nativeElement.querySelector('.menu')?.contains(event.target)) return;
        this.open.set(false);
      };
      window.addEventListener('scroll', close, { capture: true, passive: true });
      window.addEventListener('resize', close);
      onCleanup(() => {
        window.removeEventListener('scroll', close, { capture: true });
        window.removeEventListener('resize', close);
      });
    });
  }

  protected toggle(event: Event) {
    event.stopPropagation();
    const next = !this.open();
    this.position.set(null);
    this.open.set(next);
    if (next) afterNextRender(() => this.place(), { injector: this.injector });
  }

  protected choose(key: string) {
    this.close();
    this.selected.emit(key);
  }

  /** Measures the button and the menu and puts the menu below the button, or above it when it would not fit below. */
  private place() {
    const button = this.host.nativeElement.querySelector<HTMLElement>('.button');
    const menu = this.host.nativeElement.querySelector<HTMLElement>('.menu');
    if (!button || !menu) return;
    const rect = button.getBoundingClientRect();
    const height = menu.getBoundingClientRect().height;
    const below = window.innerHeight - rect.bottom - GAP;
    const above = rect.top - GAP;
    const flip = height > below && above > below;
    this.position.set({
      right: Math.max(GAP, window.innerWidth - rect.right),
      top: flip ? null : rect.bottom + GAP,
      bottom: flip ? window.innerHeight - rect.top + GAP : null,
    });
  }

  /** Closes the menu and gives focus back to the button. */
  private close() {
    this.open.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.button')?.focus();
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: Event) {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  @HostListener('keydown.escape')
  protected onEscape() {
    if (this.open()) this.close();
  }
}
