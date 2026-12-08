import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { CollectionFormPage } from './collection-form.page';
import { BASE, collection, COLLECTOR, formContext, routeWith } from './receivables.testing';

describe('CollectionFormPage', () => {
  function open(context = formContext()) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(COLLECTOR), routeWith({ customerId: 'c1' })] });
    const fixture = TestBed.createComponent(CollectionFormPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/customers/c1/open-items`).flush(context);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const type = (fixture: ReturnType<typeof open>, selector: string, value: string) => {
    const input = el(fixture).querySelector(`${selector} input`) as HTMLInputElement;
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.blur();
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('says where the cash goes: the open shift of the collector', () => {
    const fixture = open();
    expect(text(el(fixture).querySelector('[data-testid="collection-cash-note"]'))).toContain('T-0001');
  });

  it('says the cash goes to "Caja general" when the collector has no open shift', () => {
    const fixture = open(formContext({ shift: null }));
    expect(text(el(fixture).querySelector('[data-testid="collection-cash-note"]'))).toContain('Caja general');
  });

  it('applies what is paid to the oldest documents first', () => {
    const fixture = open();
    type(fixture, '[data-testid="collection-tender-0"] rs-money-input', '120');
    (el(fixture).querySelector('[data-testid="collection-apply-oldest"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="collection-allocated"]'))).toBe('120,00');
    expect(text(el(fixture).querySelector('[data-testid="collection-difference"]'))).toBe('0,00');
    expect((el(fixture).querySelector('[data-testid="collection-save"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not let save while what is paid differs from what is applied', () => {
    const fixture = open();
    type(fixture, '[data-testid="collection-tender-0"] rs-money-input', '40');
    fixture.detectChanges();
    expect((el(fixture).querySelector('[data-testid="collection-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds the store credit as a payment line, up to what the customer has', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="collection-use-credit"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="collection-tendered"]'))).toBe('30,00');
  });

  it('sends the collection and opens it', () => {
    const fixture = open();
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    type(fixture, '[data-testid="collection-tender-0"] rs-money-input', '60');
    (el(fixture).querySelector('[data-testid="collection-apply-oldest"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="collection-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/collections`);
    expect(request.request.body).toMatchObject({ customerId: 'c1', tenders: [{ method: 'CASH', amount: '60.00' }], allocations: [{ itemId: 'p1', amount: '60.00' }] });
    request.flush(collection());
    expect(navigate).toHaveBeenCalledWith(['/accounting/collections', 'col1']);
  });

  it('shows the message of the API when it refuses', () => {
    const fixture = open();
    type(fixture, '[data-testid="collection-tender-0"] rs-money-input', '60');
    (el(fixture).querySelector('[data-testid="collection-apply-oldest"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="collection-save"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/collections`).flush({ code: 'EXCEEDS_BALANCE', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="collection-error"]'))).toContain('No puedes cobrar más');
  });

  it('says the customer owes nothing when there are no open documents', () => {
    const fixture = open(formContext({ openItems: [] }));
    expect(el(fixture).querySelector('[data-testid="collection-nothing-owed"]')).not.toBeNull();
  });
});
