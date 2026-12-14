import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { ACCOUNT_NATURE_LABELS, ACCOUNT_TYPE_LABELS, type AccountingChartInfo, type AccountItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  IconComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  RowActionComponent,
  SelectComponent,
  SkeletonComponent,
  ToastService,
  TreeTableCellDirective,
  TreeTableComponent,
  treeParentIds,
  type RowMenuItem,
  type SelectOption,
  type TreeTableRow,
} from '@rodasoft/ui';
import type { Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage } from '../accounting-format';
import { AccountFormDialog } from './account-form.dialog';
import { ImportAccountsDialog } from './import-accounts.dialog';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: 'var(--size-column)' },
  { key: 'name', label: 'Nombre' },
  { key: 'type', label: 'Tipo', width: 'var(--size-filter)' },
  { key: 'nature', label: 'Naturaleza', width: 'var(--size-filter)' },
  { key: 'postable', label: 'Imputable', type: 'status', width: 'var(--size-filter)' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: 'var(--size-control-lg)' },
];

const STATUS_OPTIONS: SelectOption<string>[] = [
  { value: 'ACTIVE', label: 'Activas' },
  { value: 'INACTIVE', label: 'Inactivas' },
];
const POSTABLE_OPTIONS: SelectOption<string>[] = [{ value: 'yes', label: 'Solo imputables' }];
const SEARCH_DEBOUNCE_MS = 300;

/**
 * CN-02 · Chart of accounts (HU-CON-07): the tree of accounts with search and filters, add / edit / deactivate / delete, import and export.
 * A search keeps the ancestors of what it finds so the tree stays whole, and opens them.
 */
@Component({
  selector: 'rs-accounts-page',
  imports: [
    AccountFormDialog,
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconComponent,
    ImportAccountsDialog,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    TreeTableCellDirective,
    TreeTableComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './accounts.page.html',
  styleUrl: '../accounting-list.scss',
})
export class AccountsPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Plan de cuentas' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly postableOptions = POSTABLE_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly AccountItem[]>([]);
  protected readonly info = signal<AccountingChartInfo | null>(null);

  protected readonly searchText = signal('');
  private readonly query = signal('');
  protected readonly statusFilter = signal<string | null>(null);
  protected readonly postableFilter = signal<string | null>(null);
  protected readonly expanded = signal<readonly string[]>([]);

  protected readonly hasFilters = computed(() => !!this.query() || !!this.searchText().trim() || this.statusFilter() !== null || this.postableFilter() !== null);
  protected readonly exporting = signal(false);

  // dialogs
  protected readonly formOpen = signal(false);
  protected readonly formAccount = signal<AccountItem | null>(null);
  protected readonly formParent = signal<AccountItem | null>(null);
  protected readonly importOpen = signal(false);
  protected readonly confirmTarget = signal<AccountItem | null>(null);
  protected readonly confirmKind = signal<'deactivate' | 'delete'>('deactivate');
  protected readonly confirmOpen = signal(false);
  protected readonly confirmError = signal<string | null>(null);
  protected readonly working = signal(false);

  private readonly byId = computed(() => new Map(this.items().map((item) => [item.id, item])));
  protected readonly treeRows = computed<TreeTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      parentId: item.parentId,
      label: `${item.code} ${item.name}`,
      dimmed: item.status === 'INACTIVE' || (this.hasFilters() && !item.matched),
      cells: {
        code: item.code,
        name: item.name,
        type: ACCOUNT_TYPE_LABELS[item.type],
        nature: ACCOUNT_NATURE_LABELS[item.nature],
        postable: item.isPostable ? { label: 'Imputable', status: 'success' as const } : { label: 'Acumuladora', status: 'idle' as const },
        status: item.status === 'ACTIVE' ? { label: 'Activa', status: 'success' as const } : { label: 'Inactiva', status: 'idle' as const },
        actions: null,
      },
    })),
  );
  protected readonly parentIds = computed(() => treeParentIds(this.treeRows()));
  protected readonly empty = computed(() => this.state() === 'ready' && this.items().length === 0);
  protected readonly maskHint = computed(() => this.info()?.maskHint ?? '');
  protected readonly codeMask = computed(() => this.info()?.codeMask ?? [1, 1, 1, 2, 3]);
  protected readonly maskConflicts = computed(() => this.info()?.maskConflicts ?? 0);
  protected readonly importLocked = computed(() => this.info()?.importLocked === true);

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
    this.api.chartInfo().subscribe({ next: (info) => this.info.set(info), error: () => undefined });
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api
      .accounts({
        q: this.query() || undefined,
        status: (this.statusFilter() as 'ACTIVE' | 'INACTIVE' | null) ?? undefined,
        postable: this.postableFilter() ? true : undefined,
      })
      .subscribe({
        next: (items) => {
          this.items.set(items);
          // a filter opens every parent so what matched is visible; without one only the roots are open
          this.expanded.set(this.hasFilters() ? treeParentIds(items) : items.filter((item) => item.level === 1).map((item) => item.id));
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(accountingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected onSearch(text: string) {
    this.searchText.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.query.set(text.trim());
      this.reload();
    }, SEARCH_DEBOUNCE_MS);
  }

  protected setStatus(value: unknown) {
    this.statusFilter.set(typeof value === 'string' ? value : null);
    this.reload();
  }

  protected setPostable(value: unknown) {
    this.postableFilter.set(typeof value === 'string' ? value : null);
    this.reload();
  }

  protected clearAll() {
    clearTimeout(this.searchTimer);
    this.searchText.set('');
    this.query.set('');
    this.statusFilter.set(null);
    this.postableFilter.set(null);
    this.reload();
  }

  protected expandAll() {
    this.expanded.set(this.parentIds());
  }

  protected collapseAll() {
    this.expanded.set([]);
  }

  protected itemOf(id: string): AccountItem | undefined {
    return this.byId().get(id);
  }

  protected menuFor(item: AccountItem): RowMenuItem[] {
    const menu: RowMenuItem[] = [];
    if (item.status === 'ACTIVE' && item.level < this.codeMask().length) menu.push({ key: 'add', label: 'Agregar subcuenta', icon: 'plus' });
    menu.push({ key: 'edit', label: 'Editar', icon: 'edit' });
    menu.push(item.status === 'ACTIVE' ? { key: 'deactivate', label: 'Desactivar', icon: 'close' } : { key: 'activate', label: 'Activar', icon: 'check' });
    if (!item.hasMovements && item.childCount === 0) menu.push({ key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, separated: true });
    return menu;
  }

  protected openNew() {
    this.formAccount.set(null);
    this.formParent.set(null);
    this.formOpen.set(true);
  }

  protected onAction(item: AccountItem, key: string) {
    if (key === 'add') {
      this.formAccount.set(null);
      this.formParent.set(item);
      this.formOpen.set(true);
    } else if (key === 'edit') {
      this.formAccount.set(item);
      this.formParent.set(null);
      this.formOpen.set(true);
    } else if (key === 'activate') {
      this.run(this.api.activateAccount(item.id), 'Cuenta activada.');
    } else if (key === 'deactivate' || key === 'delete') {
      this.confirmTarget.set(item);
      this.confirmKind.set(key);
      this.confirmError.set(null);
      this.confirmOpen.set(true);
    }
  }

  protected onSaved(saved: AccountItem) {
    this.toast.success(this.formAccount() ? 'Cuenta actualizada.' : 'Cuenta creada.');
    // the parent stays open so the new account shows
    if (saved.parentId) this.expanded.update((ids) => (ids.includes(saved.parentId as string) ? ids : [...ids, saved.parentId as string]));
    this.reload();
  }

  protected onImported() {
    this.api.chartInfo().subscribe({ next: (info) => this.info.set(info), error: () => undefined });
    this.reload();
  }

  protected confirm() {
    const target = this.confirmTarget();
    if (!target || this.working()) return;
    this.working.set(true);
    this.confirmError.set(null);
    const deleting = this.confirmKind() === 'delete';
    const request: Observable<unknown> = deleting ? this.api.deleteAccount(target.id) : this.api.deactivateAccount(target.id);
    request.subscribe({
      next: () => {
        this.working.set(false);
        this.confirmOpen.set(false);
        this.toast.success(deleting ? 'Cuenta eliminada.' : 'Cuenta desactivada.');
        this.reload();
      },
      error: (err: unknown) => {
        this.working.set(false);
        this.confirmError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.exportAccounts().subscribe({
      next: (blob) => {
        saveBlob(blob, 'plan-de-cuentas.xlsx');
        this.exporting.set(false);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.toast.danger(accountingMessage(problemOf(err)));
      },
    });
  }

  private run(request: Observable<unknown>, success: string) {
    request.subscribe({
      next: () => {
        this.toast.success(success);
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(accountingMessage(problemOf(err))),
    });
  }
}
