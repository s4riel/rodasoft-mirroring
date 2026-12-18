import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ToastService } from '@rodasoft/ui';
import { VatBooksReportPage } from './vat-books-report.page';

jest.mock('../../../core/file-download', () => ({ saveBlob: jest.fn() }));
const { saveBlob } = require('../../../core/file-download') as { saveBlob: jest.Mock };

const toast = { success: jest.fn(), danger: jest.fn() };

describe('VatBooksReportPage', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    jest.setSystemTime(new Date('2026-12-17T15:00:00Z'));
    saveBlob.mockClear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ToastService, useValue: toast }] });
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    jest.useRealTimers();
  });

  it('asks Invoicing’s book file for the chosen month and saves it, marking a draft', async () => {
    const fixture = TestBed.createComponent(VatBooksReportPage);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-testid=vat-books-download]') as HTMLButtonElement).click();

    const req = TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/reports/fiscal/vat-books/export');
    expect([req.request.params.get('book'), req.request.params.get('period'), req.request.params.get('format')]).toEqual(['SALES', '2026-12', 'XLSX']);
    req.flush(new Blob(['x']), { headers: { 'X-Vat-Book-Draft': 'true' } });
    fixture.detectChanges();

    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'libro-ventas-2026-12-BORRADOR.xlsx');
    expect(fixture.nativeElement.querySelector('[data-testid=vat-books-draft]')).not.toBeNull();
  });

  it('shows the error when the file cannot be built', async () => {
    const fixture = TestBed.createComponent(VatBooksReportPage);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-testid=vat-books-download]') as HTMLButtonElement).click();
    TestBed.inject(HttpTestingController).expectOne((r) => r.url.endsWith('/vat-books/export')).flush(new Blob([JSON.stringify({ code: 'X', message: 'Sin datos' })], { type: 'application/json' }), { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[data-testid=vat-books-error]')).not.toBeNull();
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
