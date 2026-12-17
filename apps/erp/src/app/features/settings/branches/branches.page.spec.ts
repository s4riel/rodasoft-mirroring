import { TestBed } from '@angular/core/testing';
import { ToastService } from '@rodasoft/ui';
import type { BranchItem } from '@rodasoft/domain';
import { chooseRowItem, http as httpOf, openRowMenu, settingsProviders, text } from '../settings.testing';
import { BranchesPage } from './branches.page';

const branch = (over: Partial<BranchItem> = {}): BranchItem => ({
  id: 'b0',
  code: 0,
  name: 'Casa matriz',
  shortCode: 'CM',
  address: null,
  city: 'La Paz',
  phone: null,
  latitude: null,
  longitude: null,
  status: 'ACTIVE',
  warehouseCount: 2,
  pointOfSaleCount: 1,
  isHeadOffice: true,
  ...over,
});
const ANNEX = branch({ id: 'b1', code: 1, name: 'Sucursal Norte', shortCode: 'SN', isHeadOffice: false, warehouseCount: 1, pointOfSaleCount: 0 });

describe('BranchesPage (HU-CFG-01)', () => {
  async function open(items: BranchItem[], granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(BranchesPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/branches').flush(items);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const fill = (testId: string, value: string) => {
    const input = document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  afterEach(() => httpOf().verify());

  it('lists the head office and the branches with their warehouses and points of sale', async () => {
    const fixture = await open([branch(), ANNEX]);
    const content = text(el(fixture));
    expect(content).toContain('Casa matriz (casa matriz)');
    expect(content).toContain('Sucursal Norte');
    expect(content).toContain('Activa');
  });

  it('never offers to deactivate the head office', async () => {
    const fixture = await open([branch(), ANNEX]);
    expect(openRowMenu(el(fixture), 'Acciones de Casa matriz', () => fixture.detectChanges())).not.toContain('branch-toggle-0');
    expect(openRowMenu(el(fixture), 'Acciones de Sucursal Norte', () => fixture.detectChanges())).toContain('branch-toggle-1');
  });

  it('creates a branch with its SIN code', async () => {
    const fixture = await open([branch()]);
    (el(fixture).querySelector('[data-testid="branch-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('branch-code', '2');
    fill('branch-name', 'Sucursal Sur');
    fill('branch-city', 'Cochabamba');
    (document.querySelector('[data-testid="branch-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/branches');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ code: 2, name: 'Sucursal Sur', address: null, phone: null, city: 'Cochabamba' });
    request.flush(branch({ id: 'b2', code: 2, name: 'Sucursal Sur' }));
    httpOf().expectOne('/api/v1/settings/branches').flush([branch()]);
  });

  it('sends the short code the person chose, in capitals, and shows it in the list', async () => {
    const fixture = await open([branch()]);
    expect(text(el(fixture))).toContain('CM');
    (el(fixture).querySelector('[data-testid="branch-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('branch-code', '2');
    fill('branch-name', 'Sucursal Sur');
    fill('branch-short-code', 'ss');
    (document.querySelector('[data-testid="branch-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/branches');
    expect(request.request.body).toMatchObject({ code: 2, name: 'Sucursal Sur', shortCode: 'SS' });
    request.flush(branch({ id: 'b2', code: 2, name: 'Sucursal Sur', shortCode: 'SS' }));
    httpOf().expectOne('/api/v1/settings/branches').flush([branch()]);
  });

  it('refuses a short code with spaces or more than four characters, and says in Spanish when it is taken', async () => {
    const fixture = await open([branch()]);
    (el(fixture).querySelector('[data-testid="branch-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('branch-code', '2');
    fill('branch-name', 'Sucursal Sur');
    fill('branch-short-code', 'S S');
    (document.querySelector('[data-testid="branch-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Hasta 4 letras o números, sin espacios.');
    httpOf().expectNone('/api/v1/settings/branches');
    fill('branch-short-code', 'CM');
    (document.querySelector('[data-testid="branch-save"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/branches').flush({ code: 'DUPLICATE_BRANCH_SHORT_CODE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Otra sucursal ya usa ese código en los números.');
  });

  it('says in Spanish that the SIN code is already taken', async () => {
    const fixture = await open([branch()]);
    (el(fixture).querySelector('[data-testid="branch-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('branch-code', '1');
    fill('branch-name', 'Otra');
    (document.querySelector('[data-testid="branch-save"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/branches').flush({ code: 'DUPLICATE_BRANCH_CODE', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Ya existe una sucursal con ese código SIN.');
  });

  it('explains that a branch with an open cash register cannot be deactivated', async () => {
    const fixture = await open([branch(), ANNEX]);
    chooseRowItem(el(fixture), 'Acciones de Sucursal Norte', 'branch-toggle-1', () => fixture.detectChanges());
    httpOf().expectOne('/api/v1/settings/branches/b1/deactivate').flush({ code: 'BRANCH_HAS_OPEN_CASH', message: 'x' }, { status: 409, statusText: 'Conflict' });
    expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toContain('No se puede desactivar: tiene una caja abierta. Ciérrala primero.');
  });

  it('is read-only for who cannot manage branches', async () => {
    const fixture = await open([branch(), ANNEX], ['settings.company.view']);
    expect(el(fixture).querySelector('[data-testid="branch-new"]')).toBeNull();
    expect(openRowMenu(el(fixture), 'Acciones de Sucursal Norte', () => fixture.detectChanges())).toEqual(['branch-warehouses-1', 'branch-points-of-sale-1']);
  });
});
