import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { BRANCH_SHORT_CODE_RULE, type BranchItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  RowActionComponent,
  RowMenuItem,
  RS_PERMISSIONS,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código SIN', type: 'code', width: 'var(--size-filter)' },
  { key: 'name', label: 'Sucursal' },
  { key: 'shortCode', label: 'Código en números', type: 'code' },
  { key: 'city', label: 'Ciudad' },
  { key: 'warehouses', label: 'Almacenes', type: 'number' },
  { key: 'points', label: 'Puntos de venta', type: 'number' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

type Draft = { code: string; name: string; shortCode: string; city: string; address: string; phone: string };
const EMPTY: Draft = { code: '', name: '', shortCode: '', city: '', address: '', phone: '' };

/** HU-CFG-01 · Branches: the head office (code 0) and the others. Warehouses and points of sale are linked, not edited here. */
@Component({
  selector: 'rs-settings-branches-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RowActionComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './branches.page.html',
  styleUrl: '../settings-list.scss',
})
export class BranchesPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);
  private readonly router = inject(Router);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Sucursales' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly branches = signal<readonly BranchItem[]>([]);

  /** The branch being edited; `null` with the form open is a new one. */
  protected readonly editing = signal<BranchItem | null>(null);
  protected readonly formOpen = signal(false);
  protected readonly draft = signal<Draft>(EMPTY);
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const errors: Partial<Record<keyof Draft, string>> = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!this.editing() && !/^\d{1,4}$/.test(d.code.trim())) errors.code = 'El código SIN es un número de hasta 4 dígitos.';
    if (!d.name.trim()) errors.name = 'Escribe el nombre de la sucursal.';
    if (d.shortCode.trim() && !BRANCH_SHORT_CODE_RULE.test(d.shortCode.trim().toUpperCase())) errors.shortCode = 'Hasta 4 letras o números, sin espacios.';
    return errors;
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.branches().map((branch) => ({
      id: branch.id,
      label: branch.name,
      cells: {
        code: String(branch.code),
        name: branch.isHeadOffice ? `${branch.name} (casa matriz)` : branch.name,
        shortCode: branch.shortCode ?? '',
        city: branch.city,
        warehouses: branch.warehouseCount,
        points: branch.pointOfSaleCount,
        status: branch.status === 'ACTIVE' ? { label: 'Activa', status: 'success' as const } : { label: 'Inactiva', status: 'idle' as const },
      },
    })),
  );

  constructor() {
    this.reload();
    effect(() => {
      if (this.formOpen()) return;
      untracked(() => this.editing.set(null));
    });
  }

  protected branchOf(id: string): BranchItem | undefined {
    return this.branches().find((branch) => branch.id === id);
  }

  protected reload() {
    this.state.set('loading');
    this.api.branches().subscribe({
      next: (branches) => {
        this.branches.set(branches);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected set(key: keyof Draft, value: string) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected openNew() {
    this.editing.set(null);
    this.draft.set(EMPTY);
    this.resetForm();
    this.formOpen.set(true);
  }

  protected menuFor(branch: BranchItem): RowMenuItem[] {
    const items: RowMenuItem[] = [
      { key: 'warehouses', label: 'Almacenes', icon: 'warehouse', testId: `branch-warehouses-${branch.code}` },
      { key: 'points-of-sale', label: 'Puntos de venta', icon: 'store', testId: `branch-points-of-sale-${branch.code}` },
    ];
    if (!this.permissions().has('settings.branches.manage')) return items;
    items.push({ key: 'edit', label: 'Editar', icon: 'edit', testId: `branch-edit-${branch.code}` });
    if (!branch.isHeadOffice) {
      const active = branch.status === 'ACTIVE';
      items.push({ key: 'toggle', label: active ? 'Desactivar' : 'Reactivar', icon: active ? 'pause' : 'play', danger: active, testId: `branch-toggle-${branch.code}` });
    }
    return items;
  }

  protected onAction(branch: BranchItem, key: string): void {
    if (key === 'warehouses') void this.router.navigate(['/inventory/warehouses'], { queryParams: { branchId: branch.id } });
    else if (key === 'points-of-sale') void this.router.navigate(['/invoicing/settings']);
    else if (key === 'edit') this.openEdit(branch);
    else if (key === 'toggle') this.toggle(branch);
  }

  protected openEdit(branch: BranchItem) {
    this.editing.set(branch);
    this.draft.set({ code: String(branch.code), name: branch.name, shortCode: branch.shortCode ?? '', city: branch.city, address: branch.address ?? '', phone: branch.phone ?? '' });
    this.resetForm();
    this.formOpen.set(true);
  }

  private resetForm() {
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    const shortCode = d.shortCode.trim().toUpperCase();
    const common = { name: d.name.trim(), ...(shortCode ? { shortCode } : {}), address: d.address.trim() || null, phone: d.phone.trim() || null, ...(d.city.trim() ? { city: d.city.trim() } : {}) };
    const editing = this.editing();
    this.saving.set(true);
    this.submitError.set(null);
    const request = editing ? this.api.updateBranch(editing.id, common) : this.api.createBranch({ code: Number(d.code.trim()), ...common });
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(editing ? 'Sucursal actualizada.' : 'Sucursal creada.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected toggle(branch: BranchItem) {
    const active = branch.status === 'ACTIVE';
    (active ? this.api.deactivateBranch(branch.id) : this.api.reactivateBranch(branch.id)).subscribe({
      next: () => {
        this.toast.success(active ? 'Sucursal desactivada.' : 'Sucursal reactivada.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }
}
