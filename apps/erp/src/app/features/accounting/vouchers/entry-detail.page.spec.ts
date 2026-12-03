import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { EntryDetailPage } from './entry-detail.page';
import { detail, MANAGER } from './vouchers.testing';

const URL = '/api/v1/accounting/entries/e1';
const params = new BehaviorSubject(convertToParamMap({ id: 'e1' }));

describe('EntryDetailPage', () => {
  function open(entry: ReturnType<typeof detail> | null, granted: readonly string[] = MANAGER, failure?: { status: number }) {
    TestBed.configureTestingModule({
      providers: [...accountingProviders(granted), { provide: ActivatedRoute, useValue: { paramMap: params } }],
    });
    const fixture = TestBed.createComponent(EntryDetailPage);
    fixture.detectChanges();
    const request = httpOf().expectOne(URL);
    if (failure) request.flush({ code: 'ENTRY_NOT_FOUND', message: 'x' }, { status: failure.status, statusText: 'err' });
    else request.flush(entry);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const button = (fixture: ReturnType<typeof open>, testid: string) => el(fixture).querySelector(`[data-testid="${testid}"]`) as HTMLElement | null;
  afterEach(() => httpOf().verify());

  it('shows the lines, the totals and who posted it', () => {
    const fixture = open(detail());
    const content = text(el(fixture));
    expect(content).toContain('5.1.1.01 · Alquileres');
    expect(content).toContain('1.500,00');
    expect(content).toContain('Ana Contadora');
    expect(content).toContain('Contabilizado');
  });

  it('links the automatic entry to the document it came from', () => {
    const fixture = open(detail({ origin: 'AUTOMATIC', source: { type: 'SALE', id: 's1', number: 'V-0007', route: '/sales/history/s1' } }));
    const link = button(fixture, 'detail-source');
    expect(link).not.toBeNull();
    expect(text(link)).toContain('V-0007');
    expect(link?.getAttribute('href')).toBe('/sales/history/s1');
  });

  it('reverses a posted entry only with a reason and goes to the mirror', () => {
    const fixture = open(detail());
    const router = TestBed.inject(Router);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    button(fixture, 'detail-reverse')?.click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="reverse-confirm"]') as HTMLButtonElement).click();
    httpOf().expectNone(`${URL}/reverse`);
    const reason = document.querySelector('[data-testid="reverse-reason"]') as HTMLTextAreaElement;
    reason.value = 'Pagado dos veces por error';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="reverse-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${URL}/reverse`);
    expect(request.request.body.reason).toBe('Pagado dos veces por error');
    request.flush(detail({ id: 'e2', number: 'E-2026-0002', reversalOf: { id: 'e1', number: 'E-2026-0001' } }));
    expect(navigate).toHaveBeenCalledWith(['/accounting/entries', 'e2']);
  });

  it('hides "Revertir" from who cannot reverse', () => {
    expect(button(open(detail(), ['accounting.entries.view']), 'detail-reverse')).toBeNull();
  });

  it('offers edit and void on a draft, and no reversal', () => {
    const fixture = open(detail({ status: 'DRAFT', number: null, postedAt: null, postedByName: null }));
    expect(button(fixture, 'detail-edit')).not.toBeNull();
    expect(button(fixture, 'detail-void')).not.toBeNull();
    expect(button(fixture, 'detail-reverse')).toBeNull();
  });

  it('shows the error with a way back when the entry cannot be read', () => {
    const fixture = open(null, MANAGER, { status: 404 });
    expect(el(fixture).querySelector('[role="alert"]')).not.toBeNull();
    expect(text(el(fixture))).toContain('Volver al libro diario');
  });
});

describe('EntryDetailPage when the id changes', () => {
  it('loads the new entry instead of keeping the previous one (a reversal opens its mirror)', () => {
    params.next(convertToParamMap({ id: 'e1' }));
    TestBed.configureTestingModule({ providers: [...accountingProviders(MANAGER), { provide: ActivatedRoute, useValue: { paramMap: params } }] });
    const fixture = TestBed.createComponent(EntryDetailPage);
    fixture.detectChanges();
    httpOf().expectOne(URL).flush(detail());
    params.next(convertToParamMap({ id: 'e2' }));
    httpOf().expectOne('/api/v1/accounting/entries/e2').flush(detail({ id: 'e2', number: 'E-2026-0002', reversalOf: { id: 'e1', number: 'E-2026-0001' } }));
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('E-2026-0002');
    expect(text(fixture.nativeElement)).toContain('Revierte a');
    httpOf().verify();
  });
});

describe('EntryDetailPage without permission', () => {
  it('shows the no-permission state on a 403', () => {
    params.next(convertToParamMap({ id: 'e1' }));
    TestBed.configureTestingModule({ providers: [...accountingProviders(['accounting.accounts.view']), { provide: ActivatedRoute, useValue: { paramMap: params } }] });
    const fixture = TestBed.createComponent(EntryDetailPage);
    fixture.detectChanges();
    httpOf().expectOne(URL).flush({ code: 'FORBIDDEN', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso para ver este comprobante');
  });
});
