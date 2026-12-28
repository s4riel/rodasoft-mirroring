import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { orderView } from '../checkout/checkout.testing';
import { OrderApi, type ProofUpload } from '../data-access/order.api';
import { orderHeadline, orderTimeline, timeLeft } from './order-presentation';
import { orderLink, ORDERS_KEY, readOrderToken, saveOrderToken, tokenFromFragment } from './order-tokens';
import { OrderStore, uploadMessage } from './order.store';
import { checkProof } from './proof-file';

const failure = (status: number, code = '') => throwError(() => new HttpErrorResponse({ status, error: { code } }));
const file = (bytes: number[], size = bytes.length) => new File([new Uint8Array([...bytes, ...new Array<number>(size - bytes.length).fill(0)])], 'comprobante');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('order tokens', () => {
  beforeEach(() => localStorage.clear());

  it('keeps only number and token, newest first', () => {
    saveOrderToken(localStorage, 'PED-1', 'one');
    saveOrderToken(localStorage, 'PED-2', 'two');
    saveOrderToken(localStorage, 'PED-1', 'uno');
    expect(readOrderToken(localStorage, 'PED-1')).toBe('uno');
    expect(JSON.parse(localStorage.getItem(ORDERS_KEY) as string)).toHaveLength(2);
    expect(saveOrderToken(null, 'PED-3', 'x')).toBe(false);
  });

  it('carries the token after # so no server receives it', () => {
    const link = new URL(orderLink('https://tienda.test', 'PED-1', 'a_b-c'));
    expect(link.pathname + link.search).toBe('/pedido/PED-1');
    expect(tokenFromFragment(link.hash.slice(1))).toBe('a_b-c');
    expect(tokenFromFragment(null)).toBeNull();
  });
});

describe('order presentation', () => {
  it('has a screen for every payment status', () => {
    for (const paymentStatus of ['AWAITING_PROOF', 'IN_REVIEW', 'REJECTED', 'CONFIRMED', 'EXPIRED', 'CANCELLED'] as const) {
      const order = orderView({ paymentStatus });
      expect(orderHeadline(order).title).toBeTruthy();
      expect(orderTimeline(order).length).toBeGreaterThan(1);
      expect(orderHeadline(order).message).not.toMatch(/correo|te avisaremos/i);
    }
    expect(orderHeadline(orderView({ paymentStatus: 'CONFIRMED', orderStatus: 'DISPATCHED' })).title).toBe('Pedido despachado');
  });

  it('counts the time left and stops at zero', () => {
    const due = '2026-12-25T14:00:00.000Z';
    expect(timeLeft(due, Date.parse('2026-12-24T14:55:00.000Z'))).toBe('23 h 5 min');
    expect(timeLeft(due, Date.parse('2026-12-25T14:00:01.000Z'))).toBeNull();
  });
});

describe('proof file', () => {
  it('is judged by size and content before it is sent', async () => {
    expect(await checkProof(file(PNG))).toBeNull();
    expect(await checkProof(file([0x4d, 0x5a]))).toBe('UNSUPPORTED_FILE_TYPE');
    expect(await checkProof(file(PNG, 5 * 1024 * 1024 + 1))).toBe('FILE_TOO_LARGE');
  });

  it('explains every upload error', () => {
    for (const code of ['FILE_TOO_LARGE', 'UNSUPPORTED_FILE_TYPE', 'TOO_MANY_UPLOADS', 'PROOF_NOT_ACCEPTED', 'INSUFFICIENT_STOCK']) {
      expect(uploadMessage(new HttpErrorResponse({ status: 409, error: { code } }))).not.toContain('Revisa tu conexión');
    }
    expect(uploadMessage(new HttpErrorResponse({ status: 0 }))).toContain('Revisa tu conexión');
  });
});

describe('OrderStore', () => {
  const api = { view: jest.fn(), uploadProof: jest.fn() };
  const create = () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), OrderStore, { provide: OrderApi, useValue: api }] });
    return TestBed.inject(OrderStore);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    api.view.mockReturnValue(of(orderView()));
  });

  it('opens with the link token, keeps it, and opens later without it', async () => {
    await create().open('PED-000001', 'secret');
    expect(api.view).toHaveBeenCalledWith('PED-000001', 'secret');
    TestBed.resetTestingModule();

    const again = create();
    await again.open('PED-000001', null);
    expect(again.status()).toBe('ready');
    expect(api.view).toHaveBeenLastCalledWith('PED-000001', 'secret');
  });

  it('reveals nothing without a token or with a wrong one, and does not keep it', async () => {
    const store = create();
    await store.open('PED-000001', null);
    expect(store.status()).toBe('denied');
    expect(api.view).not.toHaveBeenCalled();

    api.view.mockReturnValue(failure(404, 'ORDER_NOT_FOUND'));
    await store.open('PED-000001', 'wrong');
    expect(store.status()).toBe('denied');
    expect(localStorage.getItem(ORDERS_KEY)).toBeNull();
  });

  it('falls back to the stored token when the link one is wrong', async () => {
    saveOrderToken(localStorage, 'PED-000001', 'good');
    api.view.mockReturnValueOnce(failure(404));
    const store = create();
    await store.open('PED-000001', 'bad');
    expect(store.status()).toBe('ready');
    expect(store.token()).toBe('good');
  });

  it('keeps the order on screen when a refresh fails', async () => {
    const store = create();
    await store.open('PED-000001', 'secret');
    api.view.mockReturnValue(failure(0));
    await store.refresh();
    expect(store.status()).toBe('ready');
    expect(store.refreshFailed()).toBe(true);
  });

  it('uploads with progress and shows the new state', async () => {
    const answer = new Subject<ProofUpload>();
    api.uploadProof.mockReturnValue(answer);
    const store = create();
    await store.open('PED-000001', 'secret');
    await store.send(file(PNG));
    answer.next({ kind: 'progress', percent: 40 });
    expect(store.upload()?.percent).toBe(40);
    answer.next({ kind: 'done', order: orderView({ paymentStatus: 'IN_REVIEW' }) });
    expect(store.upload()).toBeNull();
    expect(store.uploaded()).toBe(true);
    expect(store.order()?.paymentStatus).toBe('IN_REVIEW');
  });

  it('is not taken back by a status asked before the upload, and asks again after a cancel', async () => {
    const stale = new Subject<unknown>();
    const answer = new Subject<ProofUpload>();
    const api = { view: jest.fn(), uploadProof: jest.fn(() => answer) };
    api.view.mockReturnValueOnce(of(orderView())).mockReturnValueOnce(stale).mockReturnValue(of(orderView()));
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), OrderStore, { provide: OrderApi, useValue: api }] });
    const store = TestBed.inject(OrderStore);
    await store.open('PED-000001', 'secret');

    const refreshing = store.refresh();
    await store.send(file(PNG));
    answer.next({ kind: 'done', order: orderView({ paymentStatus: 'IN_REVIEW' }) });
    stale.next(orderView());
    stale.complete();
    await refreshing;
    expect(store.order()?.paymentStatus).toBe('IN_REVIEW');

    await store.send(file(PNG));
    store.cancelUpload();
    expect(api.view).toHaveBeenCalledTimes(3);
  });

  it('does not send a file the API would refuse, and asks for the order again after a refusal', async () => {
    const store = create();
    await store.open('PED-000001', 'secret');
    await store.send(file([1, 2, 3]));
    expect(api.uploadProof).not.toHaveBeenCalled();
    expect(store.uploadError()).toContain('no sirve');

    api.uploadProof.mockReturnValue(failure(409, 'PROOF_NOT_ACCEPTED'));
    await store.send(file(PNG));
    expect(store.uploadError()).toContain('ya no recibe');
    expect(api.view).toHaveBeenCalledTimes(2);
  });
});
