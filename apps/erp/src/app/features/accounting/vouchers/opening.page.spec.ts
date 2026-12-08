import { TestBed } from '@angular/core/testing';
import { account, accountingProviders, http as httpOf, text } from '../accounting.testing';
import { OpeningPage } from './opening.page';
import { detail, MANAGER } from './vouchers.testing';

const BASE = '/api/v1/accounting';

describe('OpeningPage', () => {
  function open(response: { entry: ReturnType<typeof detail> | null; startDate: string | null }, granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(OpeningPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/opening-entry`).flush(response);
    const posted = response.entry && response.entry.status !== 'DRAFT';
    if (!posted) {
      httpOf().expectOne((r) => r.url === `${BASE}/accounts`).flush([account({ id: 'a1', code: '1.1.1.01', name: 'Caja', isPostable: true })]);
      httpOf().expectOne((r) => r.url === `${BASE}/entries/parties`).flush([]);
    }
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const byId = (fixture: ReturnType<typeof open>, testid: string) => el(fixture).querySelector(`[data-testid="${testid}"]`) as HTMLElement | null;
  afterEach(() => httpOf().verify());

  it('shows the empty grid with import, save and post when nothing was loaded', () => {
    const fixture = open({ entry: null, startDate: null });
    expect(byId(fixture, 'opening-import')).not.toBeNull();
    expect(byId(fixture, 'opening-save')).not.toBeNull();
    expect(byId(fixture, 'opening-post')).not.toBeNull();
    expect(text(el(fixture))).toContain('Asiento de apertura');
  });

  it('hides post from who cannot post', () => {
    const fixture = open({ entry: null, startDate: null }, ['accounting.entries.view', 'accounting.entries.create']);
    expect(byId(fixture, 'opening-post')).toBeNull();
    expect(byId(fixture, 'opening-save')).not.toBeNull();
  });

  it('saves the draft with the date', () => {
    const fixture = open({ entry: null, startDate: null });
    byId(fixture, 'opening-save')?.click();
    const request = httpOf().expectOne(`${BASE}/opening-entry`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    request.flush({ entry: detail({ status: 'DRAFT', number: null, type: 'OPENING' }), startDate: null });
  });

  it('asks for confirmation before posting, and then saves and posts', () => {
    const fixture = open({ entry: null, startDate: null });
    byId(fixture, 'opening-post')?.click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('No se puede editar después');
    httpOf().expectNone(`${BASE}/opening-entry/post`);
    (document.querySelector('[data-testid="opening-post-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/opening-entry`).flush({ entry: detail({ status: 'DRAFT', number: null, type: 'OPENING' }), startDate: null });
    httpOf().expectOne(`${BASE}/opening-entry/post`).flush({ entry: detail({ number: 'A-2026-0001', type: 'OPENING' }), startDate: '2026-12-01' });
    fixture.detectChanges();
    expect(byId(fixture, 'opening-posted')).not.toBeNull();
    expect(text(el(fixture))).toContain('A-2026-0001');
  });

  it('shows the posted opening entry and no editing', () => {
    const fixture = open({ entry: detail({ number: 'A-2026-0001', type: 'OPENING' }), startDate: '2026-12-01' });
    expect(byId(fixture, 'opening-posted')).not.toBeNull();
    expect(byId(fixture, 'opening-post')).toBeNull();
    expect(text(el(fixture))).toContain('01/12/2026');
  });

  it('shows the API refusal when posting fails', () => {
    const fixture = open({ entry: null, startDate: null });
    byId(fixture, 'opening-save')?.click();
    httpOf().expectOne(`${BASE}/opening-entry`).flush({ code: 'ENTRY_UNBALANCED', message: 'x' }, { status: 422, statusText: 'Unprocessable' });
    fixture.detectChanges();
    expect(byId(fixture, 'opening-error')).not.toBeNull();
  });

  it('shows the no-permission state on a 403', () => {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const fixture = TestBed.createComponent(OpeningPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/opening-entry`).flush({ code: 'FORBIDDEN', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso');
  });

  it('rejects a file that is not Excel or CSV before sending it', () => {
    const fixture = open({ entry: null, startDate: null });
    byId(fixture, 'opening-import')?.click();
    fixture.detectChanges();
    const component = fixture.componentInstance as unknown as { onFiles(files: File[]): void; fileError(): string | null };
    component.onFiles([new File(['x'], 'saldos.pdf')]);
    expect(component.fileError()).toContain('Excel');
    httpOf().expectNone(`${BASE}/opening-entry/import`);
  });

  it('reviews the file first (dry run) and loads it only when it has no errors', () => {
    const fixture = open({ entry: null, startDate: null });
    byId(fixture, 'opening-import')?.click();
    fixture.detectChanges();
    const component = fixture.componentInstance as unknown as { onFiles(files: File[]): void; review(): void; loadFile(): void };
    component.onFiles([new File(['x'], 'saldos.xlsx')]);
    component.review();
    const dry = httpOf().expectOne((r) => r.url === `${BASE}/opening-entry/import`);
    expect(dry.request.params.get('dryRun')).toBe('true');
    dry.flush({ dryRun: true, total: 2, valid: 2, errors: [], entry: null });
    fixture.detectChanges();
    expect(byId(fixture, 'opening-import-ok')).not.toBeNull();
    component.loadFile();
    const real = httpOf().expectOne((r) => r.url === `${BASE}/opening-entry/import`);
    expect(real.request.params.get('dryRun')).not.toBe('true');
    real.flush({ dryRun: false, total: 2, valid: 2, errors: [], entry: detail({ status: 'DRAFT', number: null, type: 'OPENING' }) });
  });
});
