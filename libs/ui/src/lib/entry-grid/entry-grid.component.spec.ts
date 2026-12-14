import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EntryGridAccount, EntryGridBankAccount, EntryGridComponent, EntryGridLine, newEntryGridLine } from './entry-grid.component';

const ACCOUNTS: EntryGridAccount[] = [
  { id: 'cash', code: '1.1.1.01', name: 'Caja' },
  { id: 'exp', code: '5.2.2.06', name: 'Gastos varios', requiresCostCenter: true },
  { id: 'ar', code: '1.1.2.01', name: 'Cuentas por cobrar', requiresParty: true },
];

@Component({
  imports: [EntryGridComponent],
  template: `<rs-entry-grid [(lines)]="lines" [accounts]="accounts" [bankAccounts]="banks" [invalidLines]="invalid()" (saveRequested)="saved = saved + 1" />`,
})
class Host {
  readonly accounts = ACCOUNTS;
  banks: EntryGridBankAccount[] = [];
  readonly lines = signal<readonly EntryGridLine[]>([newEntryGridLine(), newEntryGridLine()]);
  readonly invalid = signal<readonly number[]>([]);
  saved = 0;
}

describe('EntryGridComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const host = fixture.componentInstance;
    const grid = () => fixture.debugElement.children[0]?.componentInstance as EntryGridComponent;
    const money = (row: number, side: 'debit' | 'credit') => el.querySelectorAll<HTMLInputElement>('tbody tr')[row]?.querySelectorAll<HTMLInputElement>('rs-money-input input')[side === 'debit' ? 0 : 1] as HTMLInputElement;
    const type = (input: HTMLInputElement, text: string) => {
      input.dispatchEvent(new Event('focus'));
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const footer = (id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();
    return { fixture, el, host, grid, money, type, footer };
  }

  it('starts with the lines it is given and no totals', () => {
    const { el, footer } = setup();
    expect(el.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(footer('entry-total-debit')).toBe('0,00');
    expect(footer('entry-difference')).toBe('0,00');
  });

  it('sums Debe and Haber in cents and shows the difference', async () => {
    const { fixture, money, type, footer } = setup();
    type(money(0, 'debit'), '100,10');
    type(money(1, 'credit'), '60,05');
    await fixture.whenStable();
    expect(footer('entry-total-debit')).toBe('100,10');
    expect(footer('entry-total-credit')).toBe('60,05');
    expect(footer('entry-difference')).toBe('40,05');
  });

  it('turns the difference green only when the voucher balances', () => {
    const { fixture, el, money, type } = setup();
    type(money(0, 'debit'), '10');
    type(money(1, 'credit'), '9');
    expect(el.querySelector('.difference')?.classList.contains('unbalanced')).toBe(true);
    type(money(1, 'credit'), '10');
    fixture.detectChanges();
    expect(el.querySelector('.difference')?.classList.contains('balanced')).toBe(true);
  });

  it('keeps a line either in Debe or in Haber', () => {
    const { host, money, type } = setup();
    type(money(0, 'debit'), '50');
    type(money(0, 'credit'), '20');
    expect(host.lines()[0]).toMatchObject({ debit: null, credit: '20.00' });
  });

  it('"=" writes the amount that balances the other lines', () => {
    const { fixture, host, money, type } = setup();
    type(money(0, 'debit'), '75,50');
    money(1, 'credit').dispatchEvent(new KeyboardEvent('keydown', { key: '=', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(host.lines()[1]).toMatchObject({ credit: '75.50', debit: null });
  });

  it('"=" in the opposite side writes there what is missing', () => {
    const { fixture, host, money, type } = setup();
    type(money(0, 'debit'), '40');
    money(1, 'debit').dispatchEvent(new KeyboardEvent('keydown', { key: '=', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    // the other line already debits 40: this debit would double it, so the amount goes to Haber
    expect(host.lines()[1]).toMatchObject({ credit: '40.00', debit: null });
  });

  it('adds a line with the button, and with Enter in the amount of the last one', () => {
    const { fixture, el, host, money } = setup();
    (el.querySelector('[data-testid="entry-add-line"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.lines()).toHaveLength(3);
    money(0, 'debit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(host.lines()).toHaveLength(3);
    money(2, 'credit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(host.lines()).toHaveLength(4);
  });

  it('removes a line', () => {
    const { fixture, el, host } = setup();
    (el.querySelector('[data-testid="entry-remove-0"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.lines()).toHaveLength(1);
  });

  it('asks to save with Ctrl+Enter', () => {
    const { fixture, el, host } = setup();
    el.querySelector('table')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(host.saved).toBe(1);
  });

  it('draws the refused lines in error', () => {
    const { fixture, el, host } = setup();
    host.invalid.set([host.lines()[1]?.key ?? 0]);
    fixture.detectChanges();
    expect(el.querySelectorAll('tbody tr.invalid')).toHaveLength(1);
  });
  describe('bank account column', () => {
    const BANKS: EntryGridBankAccount[] = [
      { value: 'b1', label: 'Cuenta Unión', ledgerAccountId: 'cash' },
      { value: 'b2', label: 'Cuenta Mercantil', ledgerAccountId: 'cash' },
      { value: 'b3', label: 'Cuenta Ganadero', ledgerAccountId: 'ar' },
    ];

    it('is hidden when the company has no bank accounts and shown when it has', () => {
      const none = setup();
      expect(none.el.textContent).not.toContain('Cuenta bancaria');
      TestBed.resetTestingModule();
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.banks = BANKS;
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cuenta bancaria');
    });

    it('offers only the bank accounts of the ledger account of the line, picks the only one, and clears it when the account changes', () => {
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.banks = BANKS;
      fixture.detectChanges();
      const grid = fixture.debugElement.children[0]?.componentInstance as EntryGridComponent & { setAccount(key: number, id: string | null): void; bankOptions(line: EntryGridLine): unknown[] };
      const key = fixture.componentInstance.lines()[0].key;
      grid.setAccount(key, 'cash');
      expect(fixture.componentInstance.lines()[0].bankAccountId).toBeNull();
      expect(grid.bankOptions(fixture.componentInstance.lines()[0])).toHaveLength(2);
      grid.setAccount(key, 'ar');
      expect(fixture.componentInstance.lines()[0].bankAccountId).toBe('b3');
      grid.setAccount(key, 'exp');
      expect(fixture.componentInstance.lines()[0].bankAccountId).toBeNull();
    });
  });
});
