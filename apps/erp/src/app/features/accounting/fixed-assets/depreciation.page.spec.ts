import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { DepreciationPage } from './depreciation.page';
import { BASE, MANAGER, previewOf, run, VIEWER } from './fixed-assets.testing';

describe('DepreciationPage', () => {
  function open(granted: readonly string[] = MANAGER, preview = previewOf()) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(DepreciationPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/depreciation-runs`).flush({ rows: [run()], suggestedPeriod: '2026-12' });
    httpOf().expectOne((r) => r.url === `${BASE}/depreciation-runs/preview`).flush(preview);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('previews the suggested month with its total and lists the runs with their entry', () => {
    const fixture = open();
    expect(text(el(fixture).querySelector('[data-testid="depreciation-total"]'))).toContain('Bs 100,00');
    expect(text(el(fixture))).toContain('AF-0001');
    expect(text(el(fixture).querySelector('[data-testid="run-entry-2026-11"]'))).toBe('T-2026-0002');
  });

  it('posts the month after confirming', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="depreciation-post"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="depreciation-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${BASE}/depreciation-runs`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ period: '2026-12' });
    request.flush(run({ id: 'r2', period: '2026-12' }));
    httpOf().expectOne(`${BASE}/depreciation-runs`).flush({ rows: [run({ id: 'r2', period: '2026-12' })], suggestedPeriod: '2027-01' });
    httpOf().expectOne((r) => r.url === `${BASE}/depreciation-runs/preview`).flush(previewOf({ period: '2027-01', lines: [], total: '0.00' }));
  });

  it('blocks the run and explains why when the month cannot be posted', () => {
    const fixture = open(MANAGER, previewOf({ blocked: 'PREVIOUS_RUN_MISSING' }));
    expect(text(el(fixture).querySelector('[data-testid="depreciation-blocked"]'))).toContain('Contabiliza primero la depreciación del mes anterior');
    expect((el(fixture).querySelector('[data-testid="depreciation-post"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('cancels the latest run with a reason', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="run-cancel-2026-11"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as { cancelReason: { set(v: string): void }; confirmCancel(): void };
    page.cancelReason.set('Se registró un activo de más');
    page.confirmCancel();
    const request = httpOf().expectOne(`${BASE}/depreciation-runs/r1/cancel`);
    expect(request.request.body).toEqual({ reason: 'Se registró un activo de más' });
    request.flush(run({ status: 'CANCELLED' }));
    httpOf().expectOne(`${BASE}/depreciation-runs`).flush({ rows: [], suggestedPeriod: '2026-11' });
    httpOf().expectOne((r) => r.url === `${BASE}/depreciation-runs/preview`).flush(previewOf());
  });

  it('does not offer the run nor the cancellation to a viewer', () => {
    const fixture = open(VIEWER);
    expect(el(fixture).querySelector('[data-testid="depreciation-post"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="run-cancel-2026-11"]')).toBeNull();
  });
});
