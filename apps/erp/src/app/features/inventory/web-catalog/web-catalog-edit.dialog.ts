import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { slugify, type WebCatalogItem } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, InputGroupComponent, ModalComponent, NoteComponent, SwitchComponent, TextareaDirective, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { WebCatalogApi } from './web-catalog-api.service';

/** HU-TIE-02 · Edit what the store shows of one product: switches, web address, SEO texts and the cap of the visible stock. */
@Component({
  selector: 'rs-web-catalog-edit-dialog',
  imports: [ReactiveFormsModule, ButtonComponent, FieldComponent, InputDirective, InputGroupComponent, ModalComponent, NoteComponent, SwitchComponent, TextareaDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './web-catalog-edit.dialog.html',
  styleUrl: './web-catalog-edit.dialog.scss',
})
export class WebCatalogEditDialog {
  private readonly api = inject(WebCatalogApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  readonly item = input<WebCatalogItem | null>(null);
  readonly saved = output<WebCatalogItem>();

  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly form = new FormGroup({
    isPublished: new FormControl(false, { nonNullable: true }),
    featured: new FormControl(false, { nonNullable: true }),
    slug: new FormControl('', { nonNullable: true, validators: [Validators.pattern(/^[a-z0-9]+(-[a-z0-9]+)*$/), Validators.maxLength(160)] }),
    seoTitle: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(70)] }),
    seoDescription: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(170)] }),
    storeStockCap: new FormControl<number | null>(null, { validators: [Validators.min(0), Validators.max(1_000_000)] }),
  });

  constructor() {
    // load the form each time the dialog opens
    effect(() => {
      const item = this.item();
      if (!this.open() || !item) return;
      untracked(() => {
        this.submitError.set(null);
        this.form.reset({
          isPublished: item.isPublished,
          featured: item.featured,
          slug: item.slug ?? '',
          seoTitle: item.seoTitle ?? '',
          seoDescription: item.seoDescription ?? '',
          storeStockCap: item.storeStockCap,
        });
      });
    });
  }

  protected suggestSlug() {
    const item = this.item();
    if (item) this.form.controls.slug.setValue(slugify(`${item.name} ${item.sku}`));
  }

  protected cancel() {
    this.open.set(false);
  }

  protected submit() {
    const item = this.item();
    if (!item || this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .update(item.id, {
        isPublished: v.isPublished,
        featured: v.featured,
        ...(v.slug ? { slug: v.slug } : {}),
        seoTitle: v.seoTitle.trim() || null,
        seoDescription: v.seoDescription.trim() || null,
        storeStockCap: v.storeStockCap === null || (v.storeStockCap as unknown) === '' ? null : Number(v.storeStockCap),
      })
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          this.toast.success('Datos web guardados');
          this.saved.emit(updated);
          this.open.set(false);
        },
        error: (err) => {
          this.saving.set(false);
          this.submitError.set(problemOf(err).message);
        },
      });
  }
}
