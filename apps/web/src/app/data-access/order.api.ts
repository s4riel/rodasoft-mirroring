import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ORDER_TOKEN_HEADER, type CreateStoreOrderInput, type StoreOrderCreated, type StoreOrderView } from '@rodasoft/domain';
import { Observable } from 'rxjs';
import { STORE_API_URL } from './store-api.client';

export type ProofUpload = { kind: 'progress'; percent: number } | { kind: 'done'; order: StoreOrderView };

/** The order endpoints of the store (`/store/orders`). Browser only: both pages that use it are client-rendered. */
@Injectable({ providedIn: 'root' })
export class OrderApi {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly base = `${inject(STORE_API_URL).replace(/\/+$/, '')}/store`;

  create(body: CreateStoreOrderInput, idempotencyKey: string) {
    return this.http.post<StoreOrderCreated>(`${this.base}/orders`, body, { headers: new HttpHeaders({ 'Idempotency-Key': idempotencyKey }) });
  }

  /** The token travels in a header, never in the address, so no server or proxy log keeps it. */
  view(code: string, token: string) {
    return this.http.get<StoreOrderView>(`${this.base}/orders/${encodeURIComponent(code)}`, {
      headers: new HttpHeaders({ [ORDER_TOKEN_HEADER]: token }),
    });
  }

  /** `XMLHttpRequest`, because the app's `fetch` backend does not report upload progress. */
  uploadProof(code: string, token: string, file: Blob, fileName: string): Observable<ProofUpload> {
    return new Observable<ProofUpload>((subscriber) => {
      const view = this.document.defaultView as Window & typeof globalThis;
      const request = new view.XMLHttpRequest();
      const fail = (status: number, error: unknown) => subscriber.error(new HttpErrorResponse({ status, error }));
      request.open('POST', `${this.base}/orders/${encodeURIComponent(code)}/payment-proof`);
      request.setRequestHeader(ORDER_TOKEN_HEADER, token);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) subscriber.next({ kind: 'progress', percent: Math.round((event.loaded / event.total) * 100) });
      };
      request.onload = () => {
        let body: unknown = null;
        try {
          body = JSON.parse(request.responseText);
        } catch {
          // a proxy may answer with its own page (413, 502)
        }
        if (request.status >= 200 && request.status < 300 && body) {
          subscriber.next({ kind: 'done', order: body as StoreOrderView });
          subscriber.complete();
        } else fail(request.status, body);
      };
      request.onerror = () => fail(0, null);
      request.ontimeout = () => fail(0, null);
      const form = new view.FormData();
      form.append('file', file, fileName);
      request.send(form);
      return () => request.abort();
    });
  }

  /** The bank QR as a blob, so the buyer can save the very image shown. */
  paymentQr() {
    return this.http.get(`${this.base}/payment-qr`, { responseType: 'blob' });
  }
}
