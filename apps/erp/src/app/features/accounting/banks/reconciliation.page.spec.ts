import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import type { BankReconciliationDetail } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { ReconciliationPage } from './reconciliation.page';
import { BASE, RECONCILER, recon, VIEWER } from './banks.testing';

const URL = `${BASE}/reconciliations/b1/2026-12`;

describe('ReconciliationPage', () => {
  function open(detail: BankReconciliationDetail = recon(), granted: readonly string[] = RECONCILER) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(granted), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'b1', period: '2026-12' }) } } }] });
    const fixture = TestBed.createComponent(ReconciliationPage);
    fixture.detectChanges();
    httpOf().expectOne(URL).flush(detail);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const click = (fixture: ReturnType<typeof open>, testid: string) => {
    (document.querySelector(`[data-testid="${testid}"]`) as HTMLElement).click();
    fixture.detectChanges();
  };
  const pick = (fixture: ReturnType<typeof open>, rowTestid: string) => {
    (el(fixture).querySelector(`[data-testid="${rowTestid}"] input[type="checkbox"]`) as HTMLInputElement).click();
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('shows the statement and the books side by side with the balances', () => {
    const fixture = open();
    const content = text(el(fixture));
    expect(content).toContain('Extracto del banco');
    expect(content).toContain('Libros de la empresa');
    expect(content).toContain('Comisión');
    expect(content).toContain('T-2026-0001');
    expect(content).toContain('Saldo del extracto');
    expect(content).toContain('Bs 295,00');
    expect(el(fixture).querySelector('[data-testid="recon-status"]')?.textContent).toContain('Abierto');
  });

  it('asks for the opening balance of the books before the first reconciliation and starts it', () => {
    const fixture = open(recon({ started: false, suggestedOpening: '0.00', actions: ['START'], suggestions: [], summary: { ...recon().summary, blockers: ['NOT_STARTED'], canClose: false } }));
    expect(el(fixture).querySelector('[data-testid="recon-not-started"]')).not.toBeNull();
    expect(el(fixture).querySelector('[data-testid="recon-statement"]')).toBeNull();
    expect((el(fixture).querySelector('[data-testid="recon-start"]') as HTMLButtonElement).disabled).toBe(false);
    click(fixture, 'recon-start');
    const request = httpOf().expectOne(`${URL}/start`);
    expect(request.request.body).toEqual({ openingBalance: '0.00' });
    request.flush(recon());
  });

  it('highlights the suggestions and accepts them all', () => {
    const fixture = open();
    expect(el(fixture).querySelector('[data-testid="recon-s-s1"]')?.classList.contains('suggested')).toBe(true);
    expect(el(fixture).querySelector('[data-testid="recon-s-s2"]')?.classList.contains('suggested')).toBe(false);
    click(fixture, 'recon-accept-all');
    const request = httpOf().expectOne(`${URL}/matches/accept-suggestions`);
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-12-08T10:00:00.000Z' });
    request.flush(recon({ suggestions: [], groups: [{ groupId: 'g1', kind: 'SUGGESTED', statementLineIds: ['s1'], journalLineIds: ['j1'], amount: '300.00' }], statementLines: recon().statementLines.map((l) => (l.id === 's1' ? { ...l, groupId: 'g1' } : l)), bookLines: recon().bookLines.map((l) => ({ ...l, groupId: 'g1' })) }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Conciliada');
    expect(el(fixture).querySelector('[data-testid="recon-accept-all"]')).toBeNull();
  });

  it('shows the confidence of each suggestion: high when the references match, medium otherwise', () => {
    const fixture = open(recon({ suggestions: [{ statementLineIds: ['s1'], journalLineIds: ['j1'], basis: 'EXACT', confidence: 'HIGH' }, { statementLineIds: ['s2'], journalLineIds: ['j2'], basis: 'EXACT', confidence: 'MEDIUM' }] }));
    expect(text(el(fixture).querySelector('[data-testid="recon-confidence-s1"]'))).toBe('Confianza alta');
    expect(text(el(fixture).querySelector('[data-testid="recon-confidence-s2"]'))).toBe('Confianza media');
  });

  it('matches by hand only when both selections add up to the same total', () => {
    const fixture = open(recon({ suggestions: [] }));
    expect((el(fixture).querySelector('[data-testid="recon-match"]') as HTMLButtonElement).disabled).toBe(true);
    pick(fixture, 'recon-s-s2');
    pick(fixture, 'recon-b-j1');
    expect((el(fixture).querySelector('[data-testid="recon-match"]') as HTMLButtonElement).disabled).toBe(true);
    pick(fixture, 'recon-s-s2');
    pick(fixture, 'recon-s-s1');
    expect(el(fixture).querySelector('[data-testid="recon-picked-statement"]')?.textContent).toContain('300,00');
    const button = el(fixture).querySelector('[data-testid="recon-match"]') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    button.click();
    const request = httpOf().expectOne(`${URL}/matches`);
    expect(request.request.body).toEqual({ statementLineIds: ['s1'], journalLineIds: ['j1'], expectedUpdatedAt: '2026-12-08T10:00:00.000Z' });
    request.flush(recon({ suggestions: [] }));
  });

  it('undoes a match', () => {
    const matched = recon({ suggestions: [], groups: [{ groupId: 'g1', kind: 'MANUAL', statementLineIds: ['s1'], journalLineIds: ['j1'], amount: '300.00' }], statementLines: recon().statementLines.map((l) => (l.id === 's1' ? { ...l, groupId: 'g1' } : l)) });
    const fixture = open(matched);
    (el(fixture).querySelector('[data-testid="recon-unmatch-s1"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne((r) => r.url === `${URL}/matches/g1`);
    expect(request.request.method).toBe('DELETE');
    expect(request.request.params.get('expectedUpdatedAt')).toBe('2026-12-08T10:00:00.000Z');
    request.flush(recon());
  });

  it('closes after confirming, and keeps the button off while the month cannot close, saying why', () => {
    const blocked = open(recon({ summary: { ...recon().summary, canClose: false, balanced: false, difference: '10.00', blockers: ['DIFFERENCE'] } }));
    expect((el(blocked).querySelector('[data-testid="recon-close"]') as HTMLButtonElement).disabled).toBe(true);
    expect(text(el(blocked).querySelector('[data-testid="recon-blockers"]'))).toContain('Los saldos ajustados no coinciden');
    TestBed.resetTestingModule();
    const fixture = open();
    click(fixture, 'recon-close');
    click(fixture, 'recon-close-confirm');
    const request = httpOf().expectOne(`${URL}/close`);
    request.flush(recon({ status: 'CLOSED', closedByName: 'Ana', actions: ['REOPEN'], suggestions: [] }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="recon-status"]')?.textContent).toContain('Conciliado');
    expect(el(fixture).querySelector('[data-testid="recon-match"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="recon-close"]')).toBeNull();
  });

  it('a closed month reopens with a reason of at least ten characters', () => {
    const fixture = open(recon({ status: 'CLOSED', actions: ['REOPEN'], suggestions: [] }));
    click(fixture, 'recon-reopen');
    const reason = document.querySelector('[data-testid="recon-reopen-reason"]') as HTMLInputElement;
    reason.value = 'corto';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect((document.querySelector('[data-testid="recon-reopen-confirm"]') as HTMLButtonElement).disabled).toBe(true);
    reason.value = 'Falta un depósito en tránsito';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    click(fixture, 'recon-reopen-confirm');
    const request = httpOf().expectOne(`${URL}/reopen`);
    expect(request.request.body).toEqual({ reason: 'Falta un depósito en tránsito', expectedUpdatedAt: '2026-12-08T10:00:00.000Z' });
    request.flush(recon());
  });

  it('shows the Spanish refusal and reloads when someone else changed the reconciliation', () => {
    const fixture = open();
    click(fixture, 'recon-accept-all');
    httpOf().expectOne(`${URL}/matches/accept-suggestions`).flush({ code: 'RECONCILIATION_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    httpOf().expectOne(URL).flush(recon({ updatedAt: '2026-12-08T11:00:00.000Z' }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="recon-error"]'))).toContain('cambió mientras la mirabas');
  });

  it('tells the user to close the previous month first', () => {
    const fixture = open(recon({ previousOpenPeriod: '2026-11', actions: [], suggestions: [], summary: { ...recon().summary, canClose: false, blockers: ['PREVIOUS_OPEN'] } }));
    expect(text(el(fixture).querySelector('[data-testid="recon-previous-open"]'))).toContain('Noviembre 2026');
    expect(el(fixture).querySelector('[data-testid="recon-match"]')).toBeNull();
  });

  it('asks for the voucher a statement line needs, by direction', () => {
    const fixture = open();
    click(fixture, 'recon-voucher-s2');
    click(fixture, 'recon-voucher-confirm');
    const request = httpOf().expectOne(`${URL}/statement-lines/s2/voucher`);
    expect(request.request.body).toEqual({ type: 'CHARGE', gloss: 'Comisión', expectedUpdatedAt: '2026-12-08T10:00:00.000Z' });
    request.flush({ movement: { id: 'm9', number: 'MB-0009' } });
    // the page reloads: the server links the line to its movement, so "Contabilizando…" comes from the data and survives a reload
    const withVoucher = recon().statementLines.map((l) => (l.id === 's2' ? { ...l, voucher: { id: 'm9', number: 'MB-0009' } } : l));
    httpOf().expectOne(URL).flush(recon({ statementLines: withVoucher }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="recon-booking-s2"]'))).toBe('Contabilizando…');
    expect(el(fixture).querySelector('[data-testid="recon-voucher-s2"]')).toBeNull();
    // once the book line exists the line has a suggestion and the state clears
    click(fixture, 'recon-refresh');
    httpOf().expectOne(URL).flush(recon({ statementLines: withVoucher, suggestions: [{ statementLineIds: ['s2'], journalLineIds: ['j9'], basis: 'EXACT', confidence: 'MEDIUM' }] }));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="recon-booking-s2"]')).toBeNull();
  });

  it('refuses a second voucher for the same line with the Spanish message', () => {
    const fixture = open();
    click(fixture, 'recon-voucher-s2');
    click(fixture, 'recon-voucher-confirm');
    httpOf().expectOne(`${URL}/statement-lines/s2/voucher`).flush({ code: 'LINE_ALREADY_HAS_VOUCHER', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.querySelector('[data-testid="recon-voucher-error"]'))).toContain('ya tiene un comprobante');
  });

  it('shows no write control to someone who can only view', () => {
    const fixture = open(recon({ actions: [] }), VIEWER);
    expect(el(fixture).querySelector('[data-testid="recon-accept-all"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="recon-close"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="recon-voucher-s2"]')).toBeNull();
  });

  it('says so when the caller has no permission', () => {
    TestBed.configureTestingModule({ providers: [...accountingProviders([]), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: 'b1', period: '2026-12' }) } } }] });
    const fixture = TestBed.createComponent(ReconciliationPage);
    fixture.detectChanges();
    httpOf().expectOne(URL).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso para ver la conciliación');
  });
});
