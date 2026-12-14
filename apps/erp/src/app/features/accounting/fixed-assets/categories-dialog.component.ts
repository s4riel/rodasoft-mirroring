import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CanDirective, AccountPickerComponent, ButtonComponent, CheckboxComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, StatusPillComponent, ToastService } from '@rodasoft/ui';
import { ASSET_CATEGORY_CODE_MAX, ASSET_CATEGORY_NAME_MAX, type AssetCategoriesResponse, AssetCategoryRow, AssetCategoryWriteRequest } from '@rodasoft/domain';
import { problemOf } from '../../../core/api-error';
import { accountingMessage } from '../accounting-format';
import { FixedAssetsApi } from './fixed-assets-api.service';

/**
 * The categories of fixed assets (HU-CON-29): the DS 24051 ones with their yearly rate and the three accounts each one posts to.
 * A category that already has assets keeps its accounts and its depreciation; only its name and state change.
 */
@Component({
  selector: 'rs-asset-categories-dialog',
  imports: [AccountPickerComponent, ButtonComponent, CanDirective, CheckboxComponent, FieldComponent, FormsModule, InputDirective, ModalComponent, NoteComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './categories-dialog.component.html',
  styleUrl: './categories-dialog.component.scss',
})
export class CategoriesDialogComponent {
  private readonly api = inject(FixedAssetsApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  /** A category was created or changed: the list behind and the asset form reload their options. */
  readonly changed = output<void>();

  protected readonly codeMax = ASSET_CATEGORY_CODE_MAX;
  protected readonly nameMax = ASSET_CATEGORY_NAME_MAX;
  protected readonly data = signal<AssetCategoriesResponse | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly showInactive = signal(false);

  // the form: closed, a new category, or the one being edited
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<AssetCategoryRow | null>(null);
  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly usefulLifeYears = signal('');
  protected readonly ratePercent = signal('');
  protected readonly depreciable = signal(true);
  protected readonly active = signal(true);
  protected readonly assetAccountId = signal<string | null>(null);
  protected readonly accumulatedAccountId = signal<string | null>(null);
  protected readonly expenseAccountId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly accountOptions = computed(() => (this.data()?.accountOptions ?? []).map((a) => ({ id: a.id, code: a.code, name: a.name, postable: true })));
  protected readonly hasAssets = computed(() => (this.editing()?.assetCount ?? 0) > 0);
  protected readonly canSave = computed(() => {
    if (this.name().trim() === '' || !this.assetAccountId()) return false;
    if (!this.editing() && this.code().trim() === '') return false;
    if (this.depreciable() && (this.ratePercent().trim() === '' || !this.accumulatedAccountId())) return false;
    return true;
  });

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.formOpen.set(false);
        this.load();
      });
    });
  }

  protected load() {
    this.loadError.set(null);
    this.api.categories(this.showInactive()).subscribe({
      next: (response) => this.data.set(response),
      error: (err: unknown) => this.loadError.set(accountingMessage(problemOf(err))),
    });
  }

  protected toggleInactive(value: boolean) {
    this.showInactive.set(value);
    this.load();
  }

  protected openCreate() {
    this.editing.set(null);
    this.code.set('');
    this.name.set('');
    this.usefulLifeYears.set('');
    this.ratePercent.set('');
    this.depreciable.set(true);
    this.active.set(true);
    this.assetAccountId.set(null);
    this.accumulatedAccountId.set(null);
    this.expenseAccountId.set(null);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected openEdit(row: AssetCategoryRow) {
    this.editing.set(row);
    this.code.set(row.code);
    this.name.set(row.name);
    this.usefulLifeYears.set(row.usefulLifeYears ? String(row.usefulLifeYears) : '');
    this.ratePercent.set(row.ratePercent);
    this.depreciable.set(row.depreciable);
    this.active.set(row.status === 'ACTIVE');
    this.assetAccountId.set(row.assetAccount.id);
    this.accumulatedAccountId.set(row.accumulatedAccount?.id ?? null);
    this.expenseAccountId.set(row.expenseAccount?.id ?? null);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected save() {
    if (!this.canSave() || this.saving()) return;
    const editing = this.editing();
    const years = Number.parseInt(this.usefulLifeYears(), 10);
    const body: AssetCategoryWriteRequest = {
      ...(editing ? {} : { code: this.code().trim() }),
      name: this.name().trim(),
      usefulLifeYears: this.depreciable() && Number.isFinite(years) ? years : null,
      ratePercent: this.depreciable() ? this.ratePercent().trim().replace(',', '.') : '0',
      depreciable: this.depreciable(),
      assetAccountId: this.assetAccountId() as string,
      accumulatedAccountId: this.depreciable() ? this.accumulatedAccountId() : null,
      expenseAccountId: this.depreciable() ? this.expenseAccountId() : null,
      status: this.active() ? 'ACTIVE' : 'INACTIVE',
    };
    this.saving.set(true);
    this.formError.set(null);
    const request = editing ? this.api.updateCategory(editing.id, body) : this.api.createCategory(body);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(editing ? `Se guardó la categoría ${saved.name}.` : `Se creó la categoría ${saved.name}.`);
        this.load();
        this.changed.emit();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.formError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
