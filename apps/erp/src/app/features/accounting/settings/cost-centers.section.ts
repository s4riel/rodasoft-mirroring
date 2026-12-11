import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { CostCenterItem } from '@rodasoft/domain';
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
  RowActionComponent,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import type { RowMenuItem } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage } from '../accounting-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: 'var(--size-filter)' },
  { key: 'name', label: 'Nombre' },
  { key: 'branch', label: 'Sucursal', width: 'var(--size-card-md)' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end', width: 'var(--size-control-lg)' },
];

/** CN-07 · Cost centers (HU-CON-09). Each branch has its own, created with it; more can be added, and one with entries can only be deactivated. */
@Component({
  selector: 'rs-cost-centers-section',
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
    RowActionComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cost-centers.section.html',
  styleUrl: '../accounting-list.scss',
})
export class CostCentersSection {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly CostCenterItem[]>([]);

  protected readonly formOpen = signal(false);
  protected readonly editing = signal<CostCenterItem | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly deleteOpen = signal(false);
  protected readonly deleteTarget = signal<CostCenterItem | null>(null);
  protected readonly deleteError = signal<string | null>(null);
  protected readonly working = signal(false);

  protected readonly codeError = computed(() => (this.submitted() && !this.code().trim() ? 'Escribe el código del centro de costo.' : ''));
  protected readonly nameError = computed(() => (this.submitted() && !this.name().trim() ? 'Escribe el nombre del centro de costo.' : ''));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: item.id,
      label: item.code,
      cells: {
        code: item.code,
        name: item.name,
        branch: item.branchName ?? '—',
        status: item.status === 'ACTIVE' ? { label: 'Activo', status: 'success' as const } : { label: 'Inactivo', status: 'idle' as const },
        actions: null,
      },
    })),
  );

  constructor() {
    this.reload();
    effect(() => {
      if (!this.formOpen()) return;
      untracked(() => {
        const item = this.editing();
        this.code.set(item?.code ?? '');
        this.name.set(item?.name ?? '');
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected reload() {
    this.state.set('loading');
    this.api.costCenters().subscribe({
      next: (items) => {
        this.items.set(items);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected itemOf(id: string): CostCenterItem | undefined {
    return this.items().find((item) => item.id === id);
  }

  protected menuFor(item: CostCenterItem): RowMenuItem[] {
    const menu: RowMenuItem[] = [
      { key: 'edit', label: 'Editar', icon: 'edit' },
      item.status === 'ACTIVE' ? { key: 'deactivate', label: 'Desactivar', icon: 'close' } : { key: 'activate', label: 'Activar', icon: 'check' },
    ];
    if (!item.branchId) menu.push({ key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, separated: true });
    return menu;
  }

  protected openNew() {
    this.editing.set(null);
    this.formOpen.set(true);
  }

  protected onAction(item: CostCenterItem, key: string) {
    if (key === 'edit') {
      this.editing.set(item);
      this.formOpen.set(true);
    } else if (key === 'deactivate' || key === 'activate') {
      this.api.updateCostCenter(item.id, { status: key === 'deactivate' ? 'INACTIVE' : 'ACTIVE' }).subscribe({
        next: () => {
          this.toast.success(key === 'deactivate' ? 'Centro de costo desactivado.' : 'Centro de costo activado.');
          this.reload();
        },
        error: (err: unknown) => this.toast.danger(accountingMessage(problemOf(err))),
      });
    } else if (key === 'delete') {
      this.deleteTarget.set(item);
      this.deleteError.set(null);
      this.deleteOpen.set(true);
    }
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.codeError() || this.nameError()) return;
    const body = { code: this.code().trim(), name: this.name().trim() };
    const item = this.editing();
    this.saving.set(true);
    this.submitError.set(null);
    (item ? this.api.updateCostCenter(item.id, body) : this.api.createCostCenter(body)).subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(item ? 'Centro de costo actualizado.' : 'Centro de costo creado.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected confirmDelete() {
    const target = this.deleteTarget();
    if (!target || this.working()) return;
    this.working.set(true);
    this.deleteError.set(null);
    this.api.deleteCostCenter(target.id).subscribe({
      next: () => {
        this.working.set(false);
        this.deleteOpen.set(false);
        this.toast.success('Centro de costo eliminado.');
        this.reload();
      },
      error: (err: unknown) => {
        this.working.set(false);
        this.deleteError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
