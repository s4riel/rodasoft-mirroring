import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BASE, COLLECTOR, formContext, routeWith, statement, VIEWER } from './receivables.testing';
import { StatementPage } from './statement.page';

describe('StatementPage', () => {
  function open(granted: readonly string[] = COLLECTOR, report = statement()) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(granted), routeWith({ customerId: 'c1' })] });
    const fixture = TestBed.createComponent(StatementPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/customers/c1/statement`).flush(report);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows what the customer owes today, what is overdue, the store credit and the closing balance', () => {
    const fixture = open();
    expect(text(el(fixture).querySelector('[data-testid="statement-balance"]'))).toContain('100,00');
    expect(text(el(fixture).querySelector('[data-testid="statement-credit"]'))).toContain('30,00');
    expect(text(el(fixture).querySelector('[data-testid="statement-closing"]'))).toBe('100,00');
    expect(text(el(fixture))).toContain('Venta a crédito V-0001');
  });

  it('offers to collect and to refund the credit only to who may collect', () => {
    const collector = open();
    expect(el(collector).querySelector('[data-testid="statement-collect"]')).not.toBeNull();
    expect(el(collector).querySelector('[data-testid="statement-refund"]')).not.toBeNull();
    TestBed.resetTestingModule();
    const viewer = open(VIEWER);
    expect(el(viewer).querySelector('[data-testid="statement-collect"]')).toBeNull();
    expect(el(viewer).querySelector('[data-testid="statement-refund"]')).toBeNull();
  });

  it('e-mails the statement to the address of the customer', async () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="statement-email"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect((el(fixture).querySelector('[data-testid="statement-email-to"]') as HTMLInputElement).value).toBe('sol@example.com');
    (el(fixture).querySelector('[data-testid="statement-email-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/customers/c1/statement/email`);
    expect(request.request.body).toMatchObject({ email: 'sol@example.com' });
    request.flush({ queued: true, to: 'sol@example.com' });
  });

  it('refunds the store credit as money', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="statement-refund"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/customers/c1/open-items`).flush(formContext());
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="refund-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/store-credit-refunds`);
    expect(request.request.body).toMatchObject({ customerId: 'c1', amount: '30.00', method: 'CASH' });
    request.flush({ id: 'r1', number: 'DS-0001' });
    httpOf().expectOne((r) => r.url === `${BASE}/customers/c1/statement`).flush(statement({ storeCredit: '0.00' }));
  });

  it('says there is nothing in the range', () => {
    const fixture = open(COLLECTOR, statement({ statement: { ...statement().statement, lines: [] } }));
    expect(el(fixture).querySelector('[data-testid="statement-empty"]')).not.toBeNull();
  });
});
