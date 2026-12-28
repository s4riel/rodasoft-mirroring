import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import type { StoreOrderView } from '@rodasoft/domain';
import { firstValueFrom, type Subscription } from 'rxjs';
import { safeStorage } from '../checkout/browser-storage';
import { problemCode } from '../checkout/checkout-errors';
import { OrderApi } from '../data-access/order.api';
import { readOrderToken, saveOrderToken } from './order-tokens';
import { checkProof } from './proof-file';

/** `denied`: no token, a wrong one or no such order; all look the same on purpose. */
export type OrderStatus = 'loading' | 'ready' | 'denied' | 'error';

export interface UploadState {
  fileName: string;
  size: number;
  percent: number;
}

const UPLOAD_MESSAGES: Record<string, string> = {
  FILE_TOO_LARGE: 'El archivo pesa más de 5 MB. Toma la foto con menos calidad o envía una captura de pantalla.',
  UNSUPPORTED_FILE_TYPE: 'Ese archivo no sirve. Sube una foto (JPG, PNG o WEBP) o un PDF.',
  TOO_MANY_UPLOADS: 'Ya subiste demasiados comprobantes para este pedido. Escríbenos por WhatsApp.',
  PROOF_NOT_ACCEPTED: 'Este pedido ya no recibe comprobantes. Actualizamos su estado.',
  INSUFFICIENT_STOCK: 'Ya no quedan unidades para volver a reservar tu pedido. Antes de pagar de nuevo, escríbenos por WhatsApp.',
};

export function uploadMessage(error: unknown): string {
  const status = error instanceof HttpErrorResponse ? error.status : 0;
  if (status === 429) return 'Hiciste muchos intentos seguidos. Espera un minuto y vuelve a intentar.';
  if (status === 413) return UPLOAD_MESSAGES['FILE_TOO_LARGE'] as string;
  return UPLOAD_MESSAGES[problemCode(error)] ?? 'No pudimos subir el archivo. Revisa tu conexión y vuelve a intentar.';
}

/** One order as its buyer sees it, and the receipt upload (HU-WEB-11, 20). No DOM. */
@Injectable()
export class OrderStore {
  private readonly api = inject(OrderApi);
  private readonly window = inject(DOCUMENT).defaultView;

  readonly status = signal<OrderStatus>('loading');
  readonly order = signal<StoreOrderView | null>(null);
  readonly token = signal('');
  /** the token is kept on this device, so the address can be cleaned of it */
  readonly tokenSaved = signal(false);
  readonly refreshing = signal(false);
  readonly refreshFailed = signal(false);
  readonly upload = signal<UploadState | null>(null);
  readonly uploadError = signal('');
  readonly uploaded = signal(false);

  /** there is something to wait for: the page may ask again by itself */
  readonly waiting = computed(() => ['AWAITING_PROOF', 'IN_REVIEW'].includes(this.order()?.paymentStatus ?? ''));

  private code = '';
  /** tells a late answer of another order apart */
  private generation = 0;
  /** moves when an upload brings a newer order than any request still on its way */
  private version = 0;
  private sending: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.sending?.unsubscribe());
  }

  /** @param linkToken the token of the address' fragment, when the buyer arrived by their link */
  async open(code: string, linkToken: string | null): Promise<void> {
    const generation = ++this.generation;
    this.stopUpload();
    this.code = code;
    this.status.set('loading');
    this.order.set(null);
    this.tokenSaved.set(false);
    this.refreshFailed.set(false);
    this.uploadError.set('');
    this.uploaded.set(false);
    const stored = readOrderToken(this.storage(), code);
    const tokens = [...new Set([linkToken, stored].filter((token): token is string => !!token))];
    for (const token of tokens) {
      try {
        const order = await firstValueFrom(this.api.view(code, token));
        if (generation !== this.generation) return;
        this.token.set(token);
        this.tokenSaved.set(saveOrderToken(this.storage(), code, token));
        this.order.set(order);
        this.status.set('ready');
        return;
      } catch (error) {
        if (generation !== this.generation) return;
        // only "no such order" lets the other token try
        if ((error as HttpErrorResponse).status !== 404) {
          this.status.set('error');
          return;
        }
      }
    }
    this.status.set('denied');
  }

  async refresh(): Promise<void> {
    if (this.status() !== 'ready' || this.refreshing()) return;
    const generation = this.generation;
    const version = this.version;
    this.refreshing.set(true);
    try {
      const order = await firstValueFrom(this.api.view(this.code, this.token()));
      if (generation === this.generation && version === this.version) {
        this.order.set(order);
        this.refreshFailed.set(false);
      }
    } catch (error) {
      if (generation === this.generation) {
        if ((error as HttpErrorResponse).status === 404) this.status.set('denied');
        else this.refreshFailed.set(true);
      }
    } finally {
      this.refreshing.set(false);
    }
  }

  async send(file: File): Promise<void> {
    if (this.upload()) return;
    const generation = this.generation;
    this.uploadError.set('');
    this.uploaded.set(false);
    this.upload.set({ fileName: file.name, size: file.size, percent: 0 });
    const rejection = await checkProof(file).catch(() => 'UNSUPPORTED_FILE_TYPE' as const);
    if (generation !== this.generation || !this.upload()) return;
    if (rejection) {
      this.upload.set(null);
      this.uploadError.set(UPLOAD_MESSAGES[rejection] as string);
      return;
    }
    this.sending = this.api.uploadProof(this.code, this.token(), file, file.name).subscribe({
      next: (event) => {
        if (event.kind === 'progress') this.upload.update((state) => state && { ...state, percent: event.percent });
        else {
          this.version++;
          this.sending = null;
          this.order.set(event.order);
          this.upload.set(null);
          this.uploaded.set(true);
        }
      },
      error: (error: unknown) => {
        this.upload.set(null);
        this.uploadError.set(uploadMessage(error));
        // the order may have changed, or the file arrived and only the answer was lost
        void this.refresh();
      },
    });
  }

  cancelUpload(): void {
    const sent = !!this.sending;
    this.stopUpload();
    // the file may already have arrived: ask what the order says now
    if (sent) void this.refresh();
  }

  private stopUpload(): void {
    this.sending?.unsubscribe();
    this.sending = null;
    this.upload.set(null);
  }

  private storage(): Storage | null {
    return safeStorage(this.window, 'localStorage');
  }
}
