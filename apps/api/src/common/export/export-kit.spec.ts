import ExcelJS from 'exceljs';
import { addStreamedRow, addXlsxTitle, createReportPdf, createStreamingWorkbook, dmy, reportFilename, safeText, sendFile, XLSX_TYPE } from './index';

describe('export kit', () => {
  it('escapes cells that would start a formula, null-safe', () => {
    expect(safeText('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(safeText('+1')).toBe("'+1");
    expect(safeText('\tx')).toBe("'\tx");
    expect(safeText('\rx')).toBe("'\rx");
    expect(safeText('Juan')).toBe('Juan');
    expect(safeText(null)).toBe('');
    expect(safeText(undefined)).toBe('');
  });

  it('names the files', () => {
    expect(dmy('2026-12-31')).toBe('31/12/2026');
    expect(reportFilename('ventas-resumen', '2026-12-01', '2026-12-31', 'xlsx')).toBe('ventas-resumen-2026-12-01-2026-12-31.xlsx');
  });

  it('writes a streamed workbook that Excel can read back', async () => {
    const { sheet, finish } = createStreamingWorkbook('Ventas');
    addXlsxTitle(sheet, 'Resumen de ventas', { company: '=EVIL', nit: '123', range: '01/12/2026 al 31/12/2026' }, true);
    addStreamedRow(sheet, ['Total', '1280.00'], true);
    const content = await finish();

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(content as never);
    const rows = workbook.worksheets[0];
    expect(rows?.getRow(1).getCell(1).value).toBe('Resumen de ventas · 01/12/2026 al 31/12/2026');
    expect(rows?.getRow(2).getCell(1).value).toBe("'=EVIL · NIT 123");
    expect(rows?.getRow(4).getCell(2).value).toBe('1280.00');
  });

  it('writes a PDF with its page numbers', async () => {
    const pdf = await createReportPdf({ heading: 'Resumen', infoTitle: 'Resumen', header: { company: 'Rodalaser', nit: '123', range: '01/12/2026 al 31/12/2026' } }, (doc) => {
      doc.text('cuerpo');
      doc.addPage();
      doc.text('segunda');
    });

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('sets the download headers', () => {
    const headers: Record<string, string> = {};
    sendFile({ setHeader: (k: string, v: string) => (headers[k] = v) } as never, { filename: 'a b.xlsx', contentType: XLSX_TYPE, content: Buffer.from('x') });

    expect(headers['Content-Type']).toBe(XLSX_TYPE);
    expect(headers['Content-Disposition']).toBe('attachment; filename="a%20b.xlsx"');
  });
});
