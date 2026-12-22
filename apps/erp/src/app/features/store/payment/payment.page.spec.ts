import { TestBed } from '@angular/core/testing';
import type { StorePaymentSettingsView } from '@rodasoft/domain';
import { click, fill, http, storeProviders, text } from '../store.testing';
import { PaymentPage } from './payment.page';

const URL = '/api/v1/store/admin/payment-settings';
const EMPTY: StorePaymentSettingsView = {
  bankName: null,
  accountHolder: null,
  accountNumber: null,
  accountType: null,
  holderDocument: null,
  instructions: null,
  qrEnabled: false,
  transferEnabled: false,
  expiryHours: 24,
  hasQr: false,
};

describe('PaymentPage (HU-WEB-10)', () => {
  function open(view: StorePaymentSettingsView = EMPTY) {
    TestBed.configureTestingModule({ providers: storeProviders() });
    const fixture = TestBed.createComponent(PaymentPage);
    fixture.detectChanges();
    http().expectOne(URL).flush(view);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => http().verify());

  it('starts empty and warns that the store takes no orders', () => {
    const fixture = open();

    expect(text(fixture.nativeElement)).toContain('La tienda no recibe pedidos');
    expect((fixture.nativeElement.querySelector('[data-testid="store-account"]') as HTMLInputElement).value).toBe('');
  });

  it('does not save a transfer without the account', () => {
    const fixture = open({ ...EMPTY, transferEnabled: true });
    click('store-payment-save');
    fixture.detectChanges();

    expect(text(fixture.nativeElement)).toContain('Falta el banco, el titular, el número de cuenta.');
    http().expectNone(URL);
  });

  it('saves what was typed', () => {
    const fixture = open();
    fill('store-bank', 'Banco de prueba');
    fill('store-expiry', '48');
    fixture.detectChanges();
    click('store-payment-save');

    const request = http().expectOne(URL);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toMatchObject({ bankName: 'Banco de prueba', accountNumber: null, expiryHours: 48 });
    request.flush({ ...EMPTY, bankName: 'Banco de prueba', expiryHours: 48 });
  });
});
