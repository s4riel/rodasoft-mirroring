import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ScrollXDirective } from '../layout/scroll-x.directive';

export interface SubNavItem {
  key: string;
  label: string;
  /** With a route the item is an `<a routerLink>` (active also when the route is active); otherwise a button. */
  route?: string;
  /** Optional count badge (Figma `ShowBadge`). */
  badge?: string | number;
  disabled?: boolean;
  /** Active only on exactly this route: for a tab whose route is a prefix of the other tabs' (`/invoicing` and `/invoicing/notes`). */
  exact?: boolean;
}

/**
 * Figma: SubNav Module=Sales|Invoicing|Inventory|... built from SubNav/Item (State=Default|Active, optional badge).
 * Items come via input (e.g. Inventory: Productos, Equivalencias, Almacenes, Transferencias, Ajustes, Kardex).
 * Scrolls horizontally (snap, edge fade) when the items do not fit, keeping the active one in view after each route change.
 */
@Component({
  selector: 'rs-sub-nav',
  imports: [RouterLink, RouterLinkActive, ScrollXDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './sub-nav.component.html',
  styleUrl: './sub-nav.component.scss',
})
export class SubNavComponent {
  readonly items = input.required<readonly SubNavItem[]>();
  /** Key of the active item (Figma `State=Active`). */
  readonly activeKey = model<string | undefined>(undefined);
  /** Accessible name of the navigation landmark. */
  readonly label = input('');
}
