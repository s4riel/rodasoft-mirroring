import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PickupPointInput,
  PickupPointRow,
  ShippingZoneInput,
  ShippingZoneRow,
  StorePaymentSettingsInput,
  StorePaymentSettingsView,
  WebOrderDetail,
  WebOrderListQuery,
  WebOrderListResponse,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/store/admin';

/** The ERP side of the online store: web orders (HU-TIE-01), delivery setup (HU-TIE-05) and payment data. */
@Injectable({ providedIn: 'root' })
export class StoreApi {
  private readonly http = inject(HttpClient);

  orders(query: WebOrderListQuery): Observable<WebOrderListResponse> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<WebOrderListResponse>(`${BASE}/orders`, { params });
  }

  order(id: string): Observable<WebOrderDetail> {
    return this.http.get<WebOrderDetail>(`${BASE}/orders/${id}`);
  }

  /** The private receipt: fetched with the session, never linked directly. */
  proof(id: string): Observable<Blob> {
    return this.http.get(`${BASE}/orders/${id}/proof`, { responseType: 'blob' });
  }

  confirmPayment(id: string, reference: string | null): Observable<WebOrderDetail> {
    return this.http.post<WebOrderDetail>(`${BASE}/orders/${id}/confirm-payment`, { reference });
  }

  rejectPayment(id: string, reason: string): Observable<WebOrderDetail> {
    return this.http.post<WebOrderDetail>(`${BASE}/orders/${id}/reject-payment`, { reason });
  }

  /** Drafts in the transfers module, one per branch that holds goods of the order. */
  createOrderTransfers(id: string): Observable<WebOrderDetail> {
    return this.http.post<WebOrderDetail>(`${BASE}/orders/${id}/transfers`, {});
  }

  findOrderStock(id: string): Observable<WebOrderDetail> {
    return this.http.post<WebOrderDetail>(`${BASE}/orders/${id}/find-stock`, {});
  }

  zones(): Observable<ShippingZoneRow[]> {
    return this.http.get<ShippingZoneRow[]>(`${BASE}/shipping-zones`);
  }

  saveZone(id: string | null, input: ShippingZoneInput): Observable<ShippingZoneRow> {
    return id
      ? this.http.put<ShippingZoneRow>(`${BASE}/shipping-zones/${id}`, input)
      : this.http.post<ShippingZoneRow>(`${BASE}/shipping-zones`, input);
  }

  deleteZone(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/shipping-zones/${id}`);
  }

  pickupPoints(): Observable<PickupPointRow[]> {
    return this.http.get<PickupPointRow[]>(`${BASE}/pickup-points`);
  }

  savePickupPoint(branchId: string, input: PickupPointInput): Observable<PickupPointRow[]> {
    return this.http.put<PickupPointRow[]>(`${BASE}/pickup-points/${branchId}`, input);
  }

  paymentSettings(): Observable<StorePaymentSettingsView> {
    return this.http.get<StorePaymentSettingsView>(`${BASE}/payment-settings`);
  }

  savePaymentSettings(input: StorePaymentSettingsInput): Observable<StorePaymentSettingsView> {
    return this.http.put<StorePaymentSettingsView>(`${BASE}/payment-settings`, input);
  }

  qrImage(): Observable<Blob> {
    return this.http.get(`${BASE}/payment-settings/qr`, { responseType: 'blob' });
  }

  uploadQr(file: File): Observable<StorePaymentSettingsView> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<StorePaymentSettingsView>(`${BASE}/payment-settings/qr`, body);
  }

  removeQr(): Observable<StorePaymentSettingsView> {
    return this.http.delete<StorePaymentSettingsView>(`${BASE}/payment-settings/qr`);
  }
}
