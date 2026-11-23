import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import type { ApportionmentBasis, ApportionmentPreview, ApportionmentScope, ImportBranchOption, ImportFileDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  FilterChipComponent,
  KpiCardComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { forkJoin } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { BASIS_LABELS, formatMoney, percentText, purchasingMessage, SCOPE_LABELS } from '../purchasing-format';
import { ImportConfirmDialog } from './import-confirm.dialog';
import { ImportsApi } from './imports-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const BASES: ApportionmentBasis[] = ['FOB_VALUE', 'WEIGHT', 'QUANTITY'];
const SCOPES: ApportionmentScope[] = ['ALL_PRODUCTS', 'RECEIVED_ONLY'];

/**
 * CO-16 · Apportion the expenses of an import: the basis (FOB value, weight or quantity) and the scope (all the products or only the
 * received ones) are chips, the branch is required. Per product it shows the unit FOB, the share of expenses and the final cost; with
 * `inventory.costs.view` also the current cost and how the average would change. Nothing is stored until CO-17 confirms.
 */
@Component({
  selector: 'rs-import-apportionment-page',
  imports: [
    ButtonComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FilterChipComponent,
    ImportConfirmDialog,
    KpiCardComponent,
    NoteComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-apportionment.page.html',
  styleUrl: './import-apportionment.page.scss',
})
export class ImportApportionmentPage {
  private readonly api = inject(ImportsApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly bases = BASES;
  protected readonly scopes = SCOPES;
  protected readonly basisLabels = BASIS_LABELS;
  protected readonly scopeLabels = SCOPE_LABELS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly file = signal<ImportFileDetail | null>(null);
  protected readonly branches = signal<ImportBranchOption[]>([]);
  protected readonly preview = signal<ApportionmentPreview | null>(null);
  protected readonly previewError = signal<string | null>(null);
  protected readonly loadingPreview = signal(false);

  protected readonly basis = signal<ApportionmentBasis>('FOB_VALUE');
  protected readonly scope = signal<ApportionmentScope>('ALL_PRODUCTS');
  protected readonly branchId = signal<string | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly submitted = signal(false);

  protected readonly branchOptions = computed<SelectOption[]>(() => this.branches().map((branch) => ({ value: branch.id, label: branch.name })));
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Importaciones', link: '/purchasing/imports' },
    { label: this.file()?.number ?? 'Expediente', link: `/purchasing/imports/${this.id}` },
    { label: 'Prorrateo' },
  ]);
  protected readonly factorText = computed(() => (this.preview() ? percentText(this.preview()!.factor) : ''));
  protected readonly expensesText = computed(() => formatMoney(this.preview()?.expensesBob ?? '0.00', 'BOB'));
  protected readonly fobText = computed(() => formatMoney(this.preview()?.fobBob ?? '0.00', 'BOB'));
  protected readonly branchError = computed(() => (this.submitted() && !this.branchId() ? 'Elige la sucursal.' : ''));
  protected readonly canConfirm = computed(() => !!this.preview() && !!this.branchId() && !this.loadingPreview() && !!this.file()?.canConfirm);

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    forkJoin({ file: this.api.detail(this.id), branches: this.api.branches() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ file, branches }) => {
          this.file.set(file);
          this.branches.set(branches);
          // a file that did not arrive whole can only be apportioned to what arrived
          this.scope.set(file.status === 'RECEIVED' ? 'ALL_PRODUCTS' : 'RECEIVED_ONLY');
          this.branchId.set(branches[0]?.id ?? null);
          this.state.set('ready');
          this.refresh();
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected setBasis(basis: ApportionmentBasis) {
    this.basis.set(basis);
    this.refresh();
  }

  protected setScope(scope: ApportionmentScope) {
    this.scope.set(scope);
    this.refresh();
  }

  protected setBranch(value: unknown) {
    this.branchId.set(typeof value === 'string' && value ? value : null);
    this.refresh();
  }

  /** Reads the preview of the chosen basis, scope and branch: nothing is stored. */
  private refresh() {
    this.loadingPreview.set(true);
    this.previewError.set(null);
    this.api
      .apportionment(this.id, { basis: this.basis(), scope: this.scope(), branchId: this.branchId() ?? undefined })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (preview) => {
          this.preview.set(preview);
          this.loadingPreview.set(false);
        },
        error: (err: unknown) => {
          this.preview.set(null);
          this.loadingPreview.set(false);
          this.previewError.set(purchasingMessage(problemOf(err)));
        },
      });
  }

  protected back() {
    void this.router.navigate(['/purchasing/imports', this.id]);
  }

  protected openConfirm() {
    this.submitted.set(true);
    if (this.canConfirm()) this.confirmOpen.set(true);
  }

  protected onConfirmed(file: ImportFileDetail) {
    this.toast.success(`Expediente ${file.number} confirmado`);
    void this.router.navigate(['/purchasing/imports', file.id]);
  }

  protected money(amount: string): string {
    return formatMoney(amount, 'BOB');
  }
}
