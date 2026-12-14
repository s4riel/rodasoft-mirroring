import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { account, accountingProviders, http as httpOf, text } from '../accounting.testing';
import { EntryEditorPage } from './entry-editor.page';
import { detail, MANAGER } from './vouchers.testing';

const BASE = '/api/v1/accounting';

describe('EntryEditorPage', () => {
  function open(id: string | null, entry?: ReturnType<typeof detail>, banks: unknown[] = []) {
    TestBed.configureTestingModule({
      providers: [...accountingProviders(MANAGER), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: (key: string) => (key === 'id' ? id : null) } } } }],
    });
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(EntryEditorPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/accounting/accounts` || r.url === `${BASE}/accounts`).flush([account({ id: 'a1', code: '5.1.1.01', name: 'Alquileres', isPostable: true }), account({ id: 'a2', code: '1.1.1.01', name: 'Caja', isPostable: true })]);
    httpOf().expectOne(`${BASE}/cost-centers`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/entries/parties`).flush([]);
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush({ items: banks, ledgerOptions: [] });
    if (id) httpOf().expectOne(`${BASE}/entries/${id}`).flush(entry ?? null);
    fixture.detectChanges();
    return { fixture, navigate };
  }
  const el = (fixture: ReturnType<typeof open>['fixture']) => fixture.nativeElement as HTMLElement;
  const type = (fixture: ReturnType<typeof open>['fixture'], testid: string, value: string) => {
    const input = el(fixture).querySelector(`[data-testid="${testid}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('opens an empty voucher with the totals in sight and no attachments until it is saved', () => {
    const { fixture } = open(null);
    const content = text(el(fixture));
    expect(content).toContain('Nuevo comprobante');
    expect(content).toContain('Diferencia');
    expect(content).toContain('Guarda el borrador para poder adjuntar archivos');
  });

  it('shows the bank account column only when the company has bank accounts', () => {
    const without = open(null);
    expect(text(el(without.fixture))).not.toContain('Cuenta bancaria');
    TestBed.resetTestingModule();
    const bank = { id: 'b1', name: 'Cuenta Unión', bankName: 'Banco Unión', accountNumber: '1', currency: 'BOB', status: 'ACTIVE', ledgerAccount: { id: 'a2', code: '1.1.1.01', name: 'Caja' }, posMethods: [], bookBalance: '0.00', lastReconciledPeriod: null, hasTemplate: false, updatedAt: '2026-12-01T00:00:00.000Z' };
    const withBank = open(null, undefined, [bank]);
    expect(text(el(withBank.fixture))).toContain('Cuenta bancaria');
  });

  it('asks for the gloss before sending anything', () => {
    const { fixture } = open(null);
    (el(fixture).querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectNone(`${BASE}/entries`);
    expect(text(el(fixture))).toContain('Escribe la glosa del comprobante.');
  });

  it('saves a draft and goes to its edit page', () => {
    const { fixture, navigate } = open(null);
    type(fixture, 'entry-gloss', 'Pago de alquiler');
    (el(fixture).querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/entries`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body.gloss).toBe('Pago de alquiler');
    request.flush(detail({ id: 'e9', status: 'DRAFT', number: null }));
    expect(navigate).toHaveBeenCalledWith(['/accounting/entries', 'e9', 'edit'], { replaceUrl: true });
  });

  it('posts: saves the draft, posts it and goes to the numbered voucher', () => {
    const { fixture, navigate } = open(null);
    type(fixture, 'entry-gloss', 'Pago de alquiler');
    (el(fixture).querySelector('[data-testid="editor-post"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/entries`).flush(detail({ id: 'e9', status: 'DRAFT', number: null }));
    httpOf().expectOne(`${BASE}/entries/e9/post`).flush(detail({ id: 'e9' }));
    expect(navigate).toHaveBeenCalledWith(['/accounting/entries', 'e9'], { replaceUrl: true });
  });

  it('shows the refusal in Spanish and keeps what was typed when the API says it is unbalanced', () => {
    const { fixture } = open(null);
    type(fixture, 'entry-gloss', 'Pago de alquiler');
    (el(fixture).querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/entries`).flush({ code: 'ENTRY_UNBALANCED', message: 'x' }, { status: 422, statusText: 'Unprocessable' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="entry-error"]')).not.toBeNull();
    expect((el(fixture).querySelector('[data-testid="entry-gloss"]') as HTMLInputElement).value).toBe('Pago de alquiler');
  });

  it('loads a draft to edit and sends its updatedAt back', () => {
    const { fixture } = open('e1', detail({ status: 'DRAFT', number: null }));
    expect((el(fixture).querySelector('[data-testid="entry-gloss"]') as HTMLInputElement).value).toBe('Pago de alquiler');
    (el(fixture).querySelector('[data-testid="editor-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/entries/e1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body.expectedUpdatedAt).toBe('2026-12-01T14:00:00.000Z');
    request.flush(detail({ status: 'DRAFT', number: null }));
  });

  it('sends a posted voucher to its detail instead of editing it', () => {
    const { navigate } = open('e1', detail());
    expect(navigate).toHaveBeenCalledWith(['/accounting/entries', 'e1']);
  });
});

describe('EntryEditorPage permissions', () => {
  it('hides save and post from who can only view the book', () => {
    TestBed.configureTestingModule({
      providers: [...accountingProviders(['accounting.entries.view']), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null } } } }],
    });
    const fixture = TestBed.createComponent(EntryEditorPage);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-testid="editor-save"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-testid="editor-post"]')).toBeNull();
  });
});
