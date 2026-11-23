import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { IMPORT_COMMENT_MAX, type ApportionmentBasis, type ApportionmentPreview, type ApportionmentScope, type CostDecision, type ImportFileDetail } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, ModalComponent, NoteComponent, RadioCardComponent, RadioCardGroupComponent, TextareaDirective } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { BASIS_LABELS, formatMoney, percentText, purchasingMessage, SCOPE_LABELS } from '../purchasing-format';
import { ImportsApi } from './imports-api.service';

/**
 * CO-17 · Confirm the apportionment. The file is closed for good: "Actualizar costo promedio" revalues every product that arrived,
 * "Mantener costo actual" leaves the cost as it is. An optional comment stays in the audit. The stock is not touched: it entered with
 * the receipts. This cannot be undone, and the dialog says so.
 */
@Component({
  selector: 'rs-import-confirm-dialog',
  imports: [ButtonComponent, FieldComponent, ModalComponent, NoteComponent, RadioCardComponent, RadioCardGroupComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-confirm.dialog.html',
  styleUrl: './import-confirm.dialog.scss',
})
export class ImportConfirmDialog {
  private readonly api = inject(ImportsApi);
  private readonly destroyRef = inject(DestroyRef);

  readonly open = model(false);
  readonly file = input.required<ImportFileDetail>();
  readonly preview = input.required<ApportionmentPreview>();
  readonly basis = input.required<ApportionmentBasis>();
  readonly scope = input.required<ApportionmentScope>();
  readonly branchId = input.required<string>();
  readonly confirmed = output<ImportFileDetail>();

  protected readonly commentMax = IMPORT_COMMENT_MAX;
  protected readonly decision = signal<CostDecision>('UPDATE');
  protected readonly comment = signal('');
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly basisLabels = BASIS_LABELS;
  protected readonly scopeLabels = SCOPE_LABELS;
  protected readonly formatMoney = formatMoney;
  protected readonly percentText = percentText;

  constructor() {
    // every time the dialog opens it starts clean
    effect(() => {
      if (this.open()) {
        untracked(() => {
          this.decision.set('UPDATE');
          this.comment.set('');
          this.saving.set(false);
          this.submitError.set(null);
        });
      }
    });
  }

  protected setDecision(value: unknown) {
    if (value === 'UPDATE' || value === 'KEEP') this.decision.set(value);
  }

  protected cancel() {
    if (!this.saving()) this.open.set(false);
  }

  protected confirm() {
    if (this.saving()) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .confirm(this.file().id, {
        basis: this.basis(),
        scope: this.scope(),
        branchId: this.branchId(),
        decision: this.decision(),
        comment: this.comment().trim() || null,
        expectedUpdatedAt: this.file().updatedAt,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (closed) => {
          this.saving.set(false);
          this.open.set(false);
          this.confirmed.emit(closed);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(purchasingMessage(problemOf(err)));
        },
      });
  }
}
