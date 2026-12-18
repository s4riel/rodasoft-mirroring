import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, effect, ElementRef, inject, input, model, output, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';

export type SidebarMode = 'expanded' | 'rail' | 'overlay';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface NavItem {
  label: string;
  icon: IconName;
  route: string;
  /** Optional stable identifier. */
  key?: string;
  /** Optional count shown at the end of the item (not in Figma, kept for the ERP). */
  badge?: number;
  /** Forces the Figma `State=Current` look (otherwise derived from the active route). */
  current?: boolean;
  /** Figma `State=Disabled`: rendered as non-interactive text. */
  disabled?: boolean;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/** A way out of a section that swaps the menu for its own pages (Reportes): drawn above the groups. */
export interface NavBack {
  label: string;
  route: string;
}

/**
 * Figma: Sidebar Current=Home|Inventory|... (248 px, 3 groups) built from Sidebar/NavItem
 * (State=Default|Hover|Current|Focus|Disabled). States are CSS; Current comes from the router (or `item.current`).
 * Bottom area (SIAT status, version) is projected: `<div rsSidebarFooter>`.
 * Responsive `mode`: `expanded` (248 px), `rail` (72 px, icons only, label in tooltip and aria-label) and `overlay` (off-canvas drawer with scrim,
 * opened with `[(open)]`; Esc, the scrim and following a link close it, Tab is trapped and focus returns to where it was). Emits `closed` when it closes.
 */
@Component({
  selector: 'rs-sidebar',
  imports: [RouterLink, RouterLinkActive, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-mode]': 'mode()',
    '[class.open]': 'mode() === "overlay" && open()',
    '[attr.inert]': 'mode() === "overlay" && !open() ? "" : null',
    '(document:keydown)': 'onKeydown($event)',
  },
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
})
export class SidebarComponent {
  readonly groups = input.required<NavGroup[]>();
  /** Wordmark text (Figma `brand/wordmark`; per company). */
  readonly brandName = input('');
  /** Glyph inside the red MapMarker pin (Figma uses the "bearing" glyph). */
  readonly brandIcon = input<IconName>('inventory');
  readonly homeLink = input('/');
  /** Inside a section that shows its own pages in the menu: the link that leaves it. */
  readonly back = input<NavBack | null>(null);
  /** Accessible name of the navigation landmark (Spanish copy comes from the app). */
  readonly navLabel = input('');
  /** Layout mode, chosen by the shell from the viewport width. */
  readonly mode = input<SidebarMode>('expanded');
  /** Open state of the `overlay` mode (ignored in the other modes). */
  readonly open = model(false);
  /** Emits when the overlay closes (Esc, scrim or navigation). */
  readonly closed = output<void>();

  private readonly document = inject(DOCUMENT);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private previouslyFocused: HTMLElement | null = null;

  constructor() {
    effect(() => {
      if (this.mode() !== 'overlay') return;
      if (this.open()) {
        const active = this.document.activeElement;
        this.previouslyFocused = active instanceof HTMLElement ? active : null;
        queueMicrotask(() => this.panel()?.nativeElement.querySelector<HTMLElement>(FOCUSABLE)?.focus());
      } else if (this.previouslyFocused) {
        const target = this.previouslyFocused;
        this.previouslyFocused = null;
        target.focus();
      }
    });
  }

  protected close(): void {
    if (this.mode() === 'overlay' && this.open()) {
      this.open.set(false);
      this.closed.emit();
    }
  }

  /** Following a link in the overlay closes it. */
  protected onNavigate(): void {
    this.close();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.mode() !== 'overlay' || !this.open()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      return;
    }
    if (event.key !== 'Tab') return;
    const panel = this.panel()?.nativeElement;
    if (!panel) return;
    const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = this.document.activeElement;
    if (!panel.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
