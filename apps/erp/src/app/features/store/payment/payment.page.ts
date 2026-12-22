import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  missingPaymentData,
  UPLOAD_LIMITS,
  WEB_ORDER_EXPIRY_HOURS_MAX,
  type StorePaymentSettingsInput,
  type StorePaymentSettingsView,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  FileDropzoneComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  SkeletonComponent,
  SwitchComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { StoreApi } from '../store-api.service';
import { storeMessage } from '../store-format';

type TextKey = 'bankName' | 'accountHolder' | 'accountNumber' | 'accountType' | 'holderDocument' | 'instructions';
type Form = Record<TextKey, string> & { qrEnabled: boolean; transferEnabled: boolean; expiryHours: string };

const MISSING_LABELS = { bankName: 'el banco', accountHolder: 'el titular', accountNumber: 'el número de cuenta', qr: 'la imagen del QR' } as const;

const toForm = (view: StorePaymentSettingsView): Form => ({
  bankName: view.bankName ?? '',
  accountHolder: view.accountHolder ?? '',
  accountNumber: view.accountNumber ?? '',
  accountType: view.accountType ?? '',
  holderDocument: view.holderDocument ?? '',
  instructions: view.instructions ?? '',
  qrEnabled: view.qrEnabled,
  transferEnabled: view.transferEnabled,
  expiryHours: String(view.expiryHours),
});

/** How buyers of the online store pay (HU-WEB-10): the bank account, the QR image and how long an order waits for its receipt. */
@Component({
  selector: 'rs-store-payment-page',
  imports: [
    ButtonComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FileDropzoneComponent,
    IconComponent,
    InputDirective,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    SkeletonComponent,
    SwitchComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './payment.page.html',
  styleUrls: ['../../settings/settings-list.scss', './payment.page.scss'],
})
export class PaymentPage {
  private readonly api = inject(StoreApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Tienda en línea', link: '/store' }, { label: 'Cobro' }];
  protected readonly expiryMax = WEB_ORDER_EXPIRY_HOURS_MAX;
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly saved = signal<StorePaymentSettingsView | null>(null);
  protected readonly form = signal<Form | null>(null);
  protected readonly qrUrl = signal<string | null>(null);
  protected readonly qrError = signal<string | null>(null);
  protected readonly uploading = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const form = this.form();
    const errors: { qr?: string; transfer?: string; expiry?: string } = {};
    if (!form || !this.submitted()) return errors;
    const data = { ...form, hasQr: this.saved()?.hasQr ?? false };
    const say = (missing: (keyof typeof MISSING_LABELS)[]) => (missing.length ? `Falta ${missing.map((m) => MISSING_LABELS[m]).join(', ')}.` : undefined);
    if (form.qrEnabled) errors.qr = say(missingPaymentData('QR', data));
    if (form.transferEnabled) errors.transfer = say(missingPaymentData('TRANSFER', data));
    const hours = Number(form.expiryHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > WEB_ORDER_EXPIRY_HOURS_MAX) errors.expiry = `Entre 1 y ${WEB_ORDER_EXPIRY_HOURS_MAX} horas.`;
    return errors;
  });
  /** With no method on, the store cannot take orders. */
  protected readonly closed = computed(() => !!this.saved() && !this.saved()!.qrEnabled && !this.saved()!.transferEnabled);

  constructor() {
    this.destroyRef.onDestroy(() => this.releaseQr());
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .paymentSettings()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (view) => {
          this.saved.set(view);
          this.form.set(toForm(view));
          this.state.set('ready');
          this.loadQr(view);
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(storeMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected set<K extends keyof Form>(key: K, value: Form[K]) {
    this.form.update((form) => (form ? { ...form, [key]: value } : form));
  }

  protected save() {
    const form = this.form();
    if (!form || this.saving()) return;
    this.submitted.set(true);
    if (Object.values(this.errors()).some(Boolean)) return;
    const text = (value: string) => value.trim() || null;
    const input: StorePaymentSettingsInput = {
      bankName: text(form.bankName),
      accountHolder: text(form.accountHolder),
      accountNumber: text(form.accountNumber),
      accountType: text(form.accountType),
      holderDocument: text(form.holderDocument),
      instructions: text(form.instructions),
      qrEnabled: form.qrEnabled,
      transferEnabled: form.transferEnabled,
      expiryHours: Number(form.expiryHours),
    };
    this.saving.set(true);
    this.submitError.set(null);
    this.api.savePaymentSettings(input).subscribe({
      next: (view) => {
        this.saving.set(false);
        this.saved.set(view);
        this.form.set(toForm(view));
        this.toast.success('Datos de cobro guardados.');
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(storeMessage(problemOf(err)));
      },
    });
  }

  protected upload(files: File[]) {
    const file = files[0];
    if (!file) return;
    if (file.size > UPLOAD_LIMITS['payment-qr'].maxBytes) {
      this.qrError.set('La imagen supera los 2 MB.');
      return;
    }
    this.changeQr(this.api.uploadQr(file), 'Imagen del QR guardada.');
  }

  protected removeQr() {
    this.changeQr(this.api.removeQr(), 'Imagen del QR quitada. El pago por QR quedó desactivado.');
  }

  private changeQr(request: Observable<StorePaymentSettingsView>, message: string) {
    this.uploading.set(true);
    this.qrError.set(null);
    request.subscribe({
      next: (view) => {
        this.uploading.set(false);
        this.saved.set(view);
        // keep what is being typed: only what the image changes is taken from the answer
        if (!view.hasQr) this.set('qrEnabled', false);
        this.loadQr(view);
        this.toast.success(message);
      },
      error: (err: unknown) => {
        this.uploading.set(false);
        const problem = problemOf(err);
        this.qrError.set(problem.code === 'UNSUPPORTED_FILE_TYPE' ? 'Solo se aceptan imágenes JPG, PNG o WEBP.' : storeMessage(problem));
      },
    });
  }

  private loadQr(view: StorePaymentSettingsView) {
    this.releaseQr();
    if (!view.hasQr) return;
    this.api
      .qrImage()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => this.qrUrl.set(URL.createObjectURL(blob)),
        error: () => this.qrError.set('No pudimos mostrar la imagen guardada.'),
      });
  }

  private releaseQr() {
    const url = this.qrUrl();
    if (url) URL.revokeObjectURL(url);
    this.qrUrl.set(null);
  }
}
