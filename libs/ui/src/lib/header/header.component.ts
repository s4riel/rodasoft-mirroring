import { booleanAttribute, ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, model, output, signal, viewChild } from '@angular/core';
import { AvatarComponent } from '../avatar/avatar.component';
import { ALL_BRANCHES, BranchOption } from '../context-bar/context-bar.component';
import { IconComponent } from '../icon/icon.component';
import { RowMenuComponent, RowMenuItem } from '../row-menu/row-menu.component';

let nextId = 0;

/**
 * App header (`--header-height` bar of the ERP shell: 56 px on phones and tablets, 72 px from `lg`): branch selector, global search, help, notifications and user.
 * The branch is a selector when several are offered (or `allowAll`), a plain label otherwise.
 * The `/` key focuses the search from anywhere outside a text field; Enter emits `searchSubmit`.
 * Responsive: a hamburger (`menuToggle`) toggles the navigation and, below `md`, the branch selector keeps only its icon; below `md` the search collapses to an icon that
 * opens a full-width bar. Visible texts come from the app (Spanish copy), the component has none of its own.
 */
@Component({
  selector: 'rs-header',
  imports: [IconComponent, AvatarComponent, RowMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onDocumentKeydown($event)', '(document:click)': 'onDocumentClick($event)' },
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  protected readonly branchSelectId = `rs-header-branch-${nextId++}`;
  protected readonly all = ALL_BRANCHES;
  private readonly searchInput = viewChild.required<ElementRef<HTMLInputElement>>('searchInput');

  /** Branches the user can pick; with a single one (and no `allowAll`) the selector becomes a label. */
  readonly branches = input<readonly BranchOption[]>([]);
  readonly allowAll = input(false, { transform: booleanAttribute });
  readonly branchId = model<string>(ALL_BRANCHES);
  readonly branchDisabled = input(false, { transform: booleanAttribute });
  readonly branchLabel = input('');
  readonly allLabel = input('');

  readonly searchPlaceholder = input('');
  readonly searchLabel = input('');
  readonly searchShortcut = input('/');
  readonly query = model('');

  /** Hamburger button: opens the navigation below `lg`, collapses/expands it from `lg` (the shell decides). */
  readonly menuLabel = input('');
  readonly menuExpanded = input(false);
  /** Closes the full-width search that replaces the field below `md`. */
  readonly searchCloseLabel = input('');

  readonly helpLabel = input('');
  readonly notificationsLabel = input('');
  /** Unread notifications; 0 hides the badge, above 99 it reads `99+`. */
  readonly notificationCount = input(0);

  readonly userName = input('');
  readonly userRole = input('');
  /** Photo of the user; without it (or if it fails to load) the avatar shows the initials. */
  readonly userAvatarUrl = input<string | null | undefined>(null);
  readonly userMenuLabel = input('');
  /** Items of the menu the user button opens; without items the button only emits `userClick`. */
  readonly userMenuItems = input<readonly RowMenuItem[]>([]);

  readonly searchSubmit = output<string>();
  /** The search field was clicked (the app may tell the user the search is not available yet). */
  readonly searchClick = output<void>();
  /** The hamburger was pressed. */
  readonly menuToggle = output<void>();
  readonly helpClick = output<void>();
  readonly notificationsClick = output<void>();
  readonly userClick = output<void>();
  /** An item of the user menu was chosen (its `key`); the menu closes. */
  readonly userMenuSelect = output<string>();

  protected readonly selectable = computed(() => this.allowAll() || this.branches().length > 1);
  protected readonly branchName = computed(() => {
    const id = this.branchId();
    if (id === ALL_BRANCHES && this.allowAll()) return this.allLabel();
    return (this.branches().find((b) => b.id === id) ?? this.branches()[0])?.name ?? '';
  });
  protected readonly badge = computed(() => {
    const n = this.notificationCount();
    return n > 99 ? '99+' : String(n);
  });
  protected readonly initials = computed(() =>
    this.userName()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join(''),
  );

  /** Below `md` the search collapses to an icon and opens as a full-width bar. */
  protected readonly searchOpen = signal(false);
  protected readonly userMenuOpen = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Moves the focus to the search field. */
  focusSearch(): void {
    this.searchInput().nativeElement.focus();
  }

  protected openSearch(): void {
    this.searchOpen.set(true);
    queueMicrotask(() => this.focusSearch());
  }

  protected closeSearch(event?: Event): void {
    event?.preventDefault();
    this.searchOpen.set(false);
  }

  protected toggleUserMenu(): void {
    this.userClick.emit();
    if (this.userMenuItems().length) this.userMenuOpen.update((open) => !open);
  }

  protected chooseUserItem(key: string): void {
    this.userMenuOpen.set(false);
    this.userMenuSelect.emit(key);
  }

  protected onDocumentClick(event: Event): void {
    if (this.userMenuOpen() && !(event.target as HTMLElement | null)?.closest?.('.user-menu')) this.userMenuOpen.set(false);
  }

  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.userMenuOpen()) {
      this.userMenuOpen.set(false);
      this.host.nativeElement.querySelector<HTMLButtonElement>('.user')?.focus();
      return;
    }
    const key = this.searchShortcut();
    if (!key || event.key !== key || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
    event.preventDefault();
    this.focusSearch();
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      this.searchSubmit.emit(this.query().trim());
      this.searchOpen.set(false);
    } else if (event.key === 'Escape') {
      (event.target as HTMLInputElement).blur();
      this.searchOpen.set(false);
    }
  }
}
