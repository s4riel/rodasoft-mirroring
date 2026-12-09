import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BankMovementFormContext } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BankMovementDialogComponent } from './bank-movement-dialog.component';
import { BASE, MANAGER } from './banks.testing';

const CONTEXT: BankMovementFormContext = {
  accounts: [
    { id: 'b1', name: 'Cuenta Bs', bankName: 'Banco Unión', currency: 'BOB' },
    { id: 'b2', name: 'Cuenta USD', bankName: 'Banco Unión', currency: 'USD' },
  ],
  shift: null,
  itfRate: '0.30',
};

@Component({
  imports: [BankMovementDialogComponent],
  template: `<rs-bank-movement-dialog [(open)]="open" initialType="DEPOSIT" [initialAccountId]="account()" (saved)="saved.set($event.number)" />`,
})
class HostComponent {
  readonly open = signal(true);
  readonly account = signal<string | null>('b1');
  readonly saved = signal('');
}

describe('BankMovementDialogComponent', () => {
  function open(account: string | null = 'b1') {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.account.set(account);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/bank-movements/form-context`).flush(CONTEXT);
    fixture.detectChanges();
    return fixture;
  }
  const field = (testid: string) => document.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement | null;
  const type = (fixture: ReturnType<typeof open>, testid: string, value: string) => {
    const input = field(testid) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const amount = (fixture: ReturnType<typeof open>, value: string) => {
    const input = document.querySelector('#bank-mv-amount') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('keeps the save button off until the account, amount and gloss are there, and sends the movement', () => {
    const fixture = open();
    expect((field('bank-mv-save') as HTMLButtonElement).disabled).toBe(true);
    amount(fixture, '300,00');
    type(fixture, 'bank-mv-gloss', 'Depósito de ventas');
    expect((field('bank-mv-save') as HTMLButtonElement).disabled).toBe(false);
    (field('bank-mv-save') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/bank-movements`);
    expect(request.request.body).toMatchObject({ type: 'DEPOSIT', bankAccountId: 'b1', amount: '300.00', gloss: 'Depósito de ventas', exchangeRate: null, withItf: false });
    request.flush({ id: 'm1', number: 'MB-0001' });
    fixture.detectChanges();
    expect(fixture.componentInstance.saved()).toBe('MB-0001');
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('says what the cash side is when there is no open shift', () => {
    open();
    expect(text(field('bank-mv-cash-note'))).toContain('Caja general');
  });

  it('asks for no rate and offers no ITF on a Bs account', () => {
    const fixture = open('b1');
    amount(fixture, '1000,00');
    expect(document.querySelector('#bank-mv-rate')).toBeNull();
    expect(field('bank-mv-itf')).toBeNull();
  });

  it('asks for the rate of the day and offers the ITF on a USD account', () => {
    const fixture = open('b2');
    amount(fixture, '1000,00');
    expect(document.querySelector('#bank-mv-rate')).not.toBeNull();
    expect(text(field('bank-mv-itf'))).toContain('USD 3,00');
  });

  it('sends the accepted ITF with the movement as a second ITF movement', () => {
    const fixture = open('b2');
    amount(fixture, '1000,00');
    const rate = document.querySelector('#bank-mv-rate') as HTMLInputElement;
    rate.value = '6,96';
    rate.dispatchEvent(new Event('input'));
    rate.dispatchEvent(new Event('blur'));
    type(fixture, 'bank-mv-gloss', 'Depósito en dólares');
    (field('bank-mv-itf')?.querySelector('input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect((field('bank-mv-save') as HTMLButtonElement).disabled).toBe(false);
    (field('bank-mv-save') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/bank-movements`);
    expect(request.request.body).toMatchObject({ bankAccountId: 'b2', amount: '1000.00', exchangeRate: '6.96', withItf: true });
    request.flush({ id: 'm1', number: 'MB-0001' });
  });

  it('shows the Spanish refusal of the API and stays open', () => {
    const fixture = open();
    amount(fixture, '300,00');
    type(fixture, 'bank-mv-gloss', 'Depósito');
    (field('bank-mv-save') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/bank-movements`).flush({ code: 'ITF_NOT_APPLICABLE', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(field('bank-mv-error'))).toContain('El ITF solo se registra');
    expect(fixture.componentInstance.open()).toBe(true);
  });
});
