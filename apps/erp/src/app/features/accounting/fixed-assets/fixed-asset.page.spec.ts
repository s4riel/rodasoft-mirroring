import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { FixedAssetPage } from './fixed-asset.page';
import { assetDetail, BASE, formContext, MANAGER, VIEWER } from './fixed-assets.testing';

describe('FixedAssetPage', () => {
  function open(detail = assetDetail(), granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(granted), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'a1' } } } }] });
    const fixture = TestBed.createComponent(FixedAssetPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fixed-assets/a1`).flush(detail);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the accumulated depreciation, the book value, the history and the schedule', () => {
    const content = text(el(open()));
    expect(content).toContain('AF-0001');
    expect(content).toContain('Bs 4.600,00');
    expect(content).toContain('Noviembre 2026');
    expect(content).toContain('Diciembre 2026');
    expect(content).toContain('T-2026-0001');
  });

  it('offers the disposal to whoever manages assets', () => {
    expect(el(open()).querySelector('[data-testid="asset-dispose"]')).not.toBeNull();
  });

  it('does not offer the disposal to a viewer', () => {
    expect(el(open(assetDetail(), VIEWER)).querySelector('[data-testid="asset-dispose"]')).toBeNull();
  });

  it('explains why the disposal is blocked', () => {
    const blocked = open(assetDetail({ disposeBlocked: 'DEPRECIATION_PENDING' }));
    expect(blocked.nativeElement.querySelector('[data-testid="asset-dispose"]')).toBeNull();
    expect(blocked.nativeElement.querySelector('[data-testid="asset-dispose-blocked"]')).not.toBeNull();
  });

  it('sells the asset with the price and the account that receives it', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="asset-dispose"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fixed-assets/form-context`).flush(formContext());
    const page = fixture.componentInstance as unknown as Record<string, { set(v: unknown): void }> & { dispose(): void };
    page['kind'].set('SALE');
    page['reason'].set('Se vendió a un tercero');
    page['price'].set('4000.00');
    page['counterAccountId'].set('bank1');
    page.dispose();
    const request = httpOf().expectOne(`${BASE}/fixed-assets/a1/dispose`);
    expect(request.request.body).toMatchObject({ kind: 'SALE', price: '4000.00', counterAccountId: 'bank1', reason: 'Se vendió a un tercero' });
    request.flush(assetDetail({ status: 'SOLD', disposal: { kind: 'SALE', date: '2026-12-09', reason: 'Se vendió a un tercero', price: '4000.00', result: '-600.00', counterAccount: null, entry: null } }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Vendido');
  });
});
