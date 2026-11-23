import type { PurchaseOrderPrintData } from '@rodasoft/domain';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service';

const input = (over: Partial<PurchaseOrderPrintData> = {}): PurchaseOrderPrintData => ({
  number: 'OC-0034',
  company: 'Rodalaser S.R.L.',
  supplier: { name: 'SKF Bolivia S.A.', nit: '1020304110' },
  branch: 'Huayna Kapac',
  currency: 'USD',
  expectedAt: '2026-12-10',
  termLabel: '30 días',
  notes: 'Entrega en puerta 2',
  lines: [{ code: '6205-2RS', name: 'Rodamiento 6205', quantity: 10, unitCost: '250.0000', subtotal: '2500.00' }],
  total: '2500.00',
  ...over,
});

const service = new PurchaseOrderPdfService();
const pages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
/** The text pdfkit draws is written as hex strings; this joins and decodes them. */
const drawnText = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/<([0-9a-f]+)>/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1')).join('');

describe('PurchaseOrderPdfService (HU-COM-12)', () => {
  it('produces a PDF with a header, a trailer and one page', async () => {
    const pdf = await service.render(input());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('%%EOF');
    expect(pages(pdf)).toBe(1);
  });

  it('carries the number and the total in the currency of the order', async () => {
    const usd = drawnText(await service.render(input(), { compress: false }));
    expect(usd).toContain('OC-0034');
    expect(usd).toContain('TOTAL USD 2.500,00');
    const bob = drawnText(await service.render(input({ currency: 'BOB', total: '125.00' }), { compress: false }));
    expect(bob).toContain('TOTAL Bs 125,00');
  });

  it('flows a long order onto more pages', async () => {
    const lines = Array.from({ length: 80 }, (_, i) => ({ code: `C-${i}`, name: `Producto ${i}`, quantity: 1, unitCost: '10.0000', subtotal: '10.00' }));
    expect(pages(await service.render(input({ lines, total: '800.00' })))).toBeGreaterThan(1);
  });
});
