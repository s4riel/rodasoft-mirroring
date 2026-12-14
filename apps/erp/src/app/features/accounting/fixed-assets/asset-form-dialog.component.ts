import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ASSET_DESCRIPTION_MAX, ASSET_NAME_MAX, ASSET_RESPONSIBLE_MAX, type AssetAcquisitionSource, type FixedAssetDetail, type FixedAssetFormContext, type FixedAssetWriteRequest } from '@rodasoft/domain';
import { AccountPickerComponent, ButtonComponent, FieldComponent, InputDirective, ModalComponent, MoneyInputComponent, NoteComponent, SelectComponent, SelectOption, TextareaDirective, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, today } from '../accounting-format';
import { FixedAssetsApi } from './fixed-assets-api.service';
import { money, SOURCE_OPTIONS } from './fixed-assets-format';

/**
 * The form of a new fixed asset (HU-CON-29): bought with a purchase invoice, already in the opening balance (existing) or paid some other way.
 * The value, the category and the dates are part of the entries, so they are chosen here and not edited afterwards.
 */
@Component({
  selector: 'rs-asset-form-dialog',
  imports: [AccountPickerComponent, ButtonComponent, FieldComponent, FormsModule, InputDirective, ModalComponent, MoneyInputComponent, NoteComponent, SelectComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './asset-form-dialog.component.html',
  styleUrl: './asset-form-dialog.component.scss',
})
export class AssetFormDialogComponent {
  private readonly api = inject(FixedAssetsApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  readonly saved = output<FixedAssetDetail>();

  protected readonly sourceOptions = SOURCE_OPTIONS;
  protected readonly nameMax = ASSET_NAME_MAX;
  protected readonly descriptionMax = ASSET_DESCRIPTION_MAX;
  protected readonly responsibleMax = ASSET_RESPONSIBLE_MAX;
  protected readonly maxDate = today();
  protected readonly context = signal<FixedAssetFormContext | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly categoryId = signal<string | null>(null);
  protected readonly branchId = signal<string | null>(null);
  protected readonly costCenterId = signal<string | null>(null);
  protected readonly responsibleUserId = signal<string | null>(null);
  protected readonly responsibleName = signal('');
  protected readonly source = signal<AssetAcquisitionSource>('PURCHASE_INVOICE');
  protected readonly acquisitionDate = signal(today());
  protected readonly acquisitionValue = signal<string | null>(null);
  protected readonly residualValue = signal<string | null>(null);
  protected readonly purchaseInvoiceId = signal<string | null>(null);
  protected readonly counterAccountId = signal<string | null>(null);
  protected readonly accumulatedAtStart = signal<string | null>(null);
  protected readonly accumulatedAsOf = signal(today());

  protected readonly category = computed(() => this.context()?.categories.find((c) => c.id === this.categoryId()) ?? null);
  protected readonly categoryOptions = computed<SelectOption<string>[]>(() => (this.context()?.categories ?? []).filter((c) => c.status === 'ACTIVE').map((c) => ({ value: c.id, label: c.name })));
  protected readonly branchOptions = computed<SelectOption<string>[]>(() => (this.context()?.branches ?? []).map((b) => ({ value: b.id, label: b.name })));
  protected readonly costCenterOptions = computed<SelectOption<string>[]>(() => (this.context()?.costCenters ?? []).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })));
  protected readonly userOptions = computed<SelectOption<string>[]>(() => (this.context()?.users ?? []).map((u) => ({ value: u.id, label: u.name })));
  protected readonly invoiceOptions = computed<SelectOption<string>[]>(() =>
    (this.context()?.purchaseInvoices ?? []).map((i) => ({ value: i.id, label: `${i.number} · ${i.supplierName} · Bs ${money(i.netValue)}` })),
  );
  protected readonly accountOptions = computed(() => (this.context()?.accountOptions ?? []).map((a) => ({ id: a.id, code: a.code, name: a.name, postable: true })));
  protected readonly canSave = computed(() => {
    if (this.name().trim() === '' || !this.categoryId() || !this.branchId() || !this.acquisitionValue()) return false;
    if (this.responsibleName().trim() === '' && !this.responsibleUserId()) return false;
    if (this.source() === 'PURCHASE_INVOICE' && !this.purchaseInvoiceId()) return false;
    if (this.source() === 'OTHER' && !this.counterAccountId()) return false;
    if (this.source() === 'EXISTING' && (!this.accumulatedAtStart() || !this.accumulatedAsOf())) return false;
    return true;
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.start());
    });
  }

  private start() {
    this.name.set('');
    this.description.set('');
    this.categoryId.set(null);
    this.branchId.set(null);
    this.costCenterId.set(null);
    this.responsibleUserId.set(null);
    this.responsibleName.set('');
    this.source.set('PURCHASE_INVOICE');
    this.acquisitionDate.set(today());
    this.acquisitionValue.set(null);
    this.residualValue.set(null);
    this.purchaseInvoiceId.set(null);
    this.counterAccountId.set(null);
    this.accumulatedAtStart.set(null);
    this.accumulatedAsOf.set(today());
    this.submitError.set(null);
    this.loadError.set(null);
    this.api.formContext().subscribe({
      next: (context) => this.context.set(context),
      error: (err: unknown) => this.loadError.set(accountingMessage(problemOf(err))),
    });
  }

  /** Choosing an invoice brings its net value (total less the VAT credit) and its date. */
  protected pickInvoice(id: string | null) {
    this.purchaseInvoiceId.set(id);
    const invoice = this.context()?.purchaseInvoices.find((i) => i.id === id);
    if (!invoice) return;
    this.acquisitionValue.set(invoice.netValue);
    this.acquisitionDate.set(invoice.date.slice(0, 10));
  }

  protected pickBranch(id: string | null) {
    this.branchId.set(id);
    const costCenter = this.context()?.branches.find((b) => b.id === id)?.costCenterId ?? null;
    this.costCenterId.set(costCenter);
  }

  protected save() {
    if (!this.canSave() || this.saving()) return;
    const source = this.source();
    const body: FixedAssetWriteRequest = {
      name: this.name().trim(),
      description: this.description().trim() || null,
      categoryId: this.categoryId() as string,
      branchId: this.branchId() as string,
      costCenterId: this.costCenterId(),
      responsibleUserId: this.responsibleUserId(),
      responsibleName: this.responsibleName().trim() || null,
      acquisitionSource: source,
      acquisitionDate: this.acquisitionDate(),
      acquisitionValue: this.acquisitionValue() as string,
      residualValue: this.residualValue(),
      purchaseInvoiceId: source === 'PURCHASE_INVOICE' ? this.purchaseInvoiceId() : null,
      counterAccountId: source === 'OTHER' ? this.counterAccountId() : null,
      accumulatedAtStart: source === 'EXISTING' ? this.accumulatedAtStart() : null,
      accumulatedAsOf: source === 'EXISTING' ? this.accumulatedAsOf() : null,
    };
    this.saving.set(true);
    this.submitError.set(null);
    this.api.createAsset(body).subscribe({
      next: (asset) => {
        this.saving.set(false);
        this.open.set(false);
        this.toast.success(`Se registró el activo ${asset.number}.`);
        this.saved.emit(asset);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
