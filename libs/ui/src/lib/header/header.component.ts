import { booleanAttribute, ChangeDetectionStrategy, Component, computed, ElementRef, input, model, output, viewChild } from '@angular/core';
import { AvatarComponent } from '../avatar/avatar.component';
import { ALL_BRANCHES, BranchOption } from '../context-bar/context-bar.component';
import { IconComponent } from '../icon/icon.component';

let nextId = 0;

/**
 * App header (72 px bar of the ERP shell): branch selector, global search, help, notifications and user.
 * The branch is a selector when several are offered (or `allowAll`), a plain label otherwise.
 * The `/` key focuses the search from anywhere outside a text field; Enter emits `searchSubmit`.
 * Visible texts come from the app (Spanish copy), the component has none of its own.
 */
@Component({
  selector: 'rs-header',
  imports: [IconComponent, AvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onDocumentKeydown($event)' },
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

  readonly helpLabel = input('');
  readonly notificationsLabel = input('');
  /** Unread notifications; 0 hides the badge, above 99 it reads `99+`. */
  readonly notificationCount = input(0);

  readonly userName = input('');
  readonly userRole = input('');
  readonly userMenuLabel = input('');

  readonly searchSubmit = output<string>();
  /** The search field was clicked (the app may tell the user the search is not available yet). */
  readonly searchClick = output<void>();
  readonly helpClick = output<void>();
  readonly notificationsClick = output<void>();
  readonly userClick = output<void>();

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

  /** Moves the focus to the search field. */
  focusSearch(): void {
    this.searchInput().nativeElement.focus();
  }

  protected onDocumentKeydown(event: KeyboardEvent): void {
    const key = this.searchShortcut();
    if (!key || event.key !== key || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
    event.preventDefault();
    this.focusSearch();
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') this.searchSubmit.emit(this.query().trim());
    else if (event.key === 'Escape') (event.target as HTMLInputElement).blur();
  }
}
