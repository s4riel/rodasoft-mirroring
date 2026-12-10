import { inflateSync } from 'node:zlib';
import type { BookHeader } from './book-pdf';
import { tablesToPdf } from './table-files';

/** The text a PDF draws: every Flate stream inflated and the hex strings of its text operators joined. */
function pdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const parts: string[] = [];
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      const content = inflateSync(Buffer.from(match[1] as string, 'latin1')).toString('latin1');
      for (const operator of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
        parts.push([...(operator[1] as string).matchAll(/<([0-9a-fA-F]*)>/g)].map((hex) => Buffer.from(hex[1] as string, 'hex').toString('latin1')).join(''));
      }
    } catch {
      // not a Flate stream
    }
  }
  return parts.join('\n');
}

const header: BookHeader = { company: 'Rodalaser S.R.L.', nit: '1023456789', range: '01/01/2026 al 31/12/2026', draft: false };

describe('tablesToPdf (statements)', () => {
  it('wraps a long account name over several lines instead of cutting it, and keeps every row across page breaks', async () => {
    const longName = `${'Cuentas por cobrar a clientes del exterior con garantía '.repeat(4)}ULTIMAPALABRA`;
    const rows = Array.from({ length: 120 }, (_, i) => ({ cells: [i % 10 === 0 ? `1.1.2.${i} ${longName}` : `1.1.2.${i} Cuenta ${i}`, String(i), '0.00'] }));
    const pdf = await tablesToPdf({
      sheetName: 'Balance',
      heading: 'BALANCE GENERAL',
      infoTitle: 'Balance General',
      header,
      tables: [
        {
          title: 'Activo',
          columns: [
            { header: 'Cuenta', width: 0 },
            { header: 'Debe', width: 80 },
            { header: 'Haber', width: 80 },
          ],
          rows,
        },
      ],
    });
    const text = pdfText(pdf);
    expect(text.split('ULTIMAPALABRA').length - 1).toBe(12);
    expect(text).not.toContain('…');
    // every row is drawn once, and the table continued on later pages
    for (const i of [1, 59, 119]) expect(text).toContain(`1.1.2.${i} Cuenta ${i}`);
    expect((text.match(/Cuenta\n/g) ?? []).length).toBeGreaterThan(1);
  });
});
