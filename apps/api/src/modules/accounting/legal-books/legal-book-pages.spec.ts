import PDFDocument from 'pdfkit';
import { BOOK_MARGIN, BOOK_PAGE_BOTTOM } from '../books/book-pdf';
import { ClientStalled, PageWriter, yieldToLoop, type PageColumn } from './legal-book-pages';

const columns: PageColumn[] = [
  { header: 'Fecha', x: 40, width: 60 },
  { header: 'Glosa', x: 110, width: 300 },
  { header: 'Debe', x: 420, width: 80, align: 'right' },
];

function writer() {
  // like the streaming book: no bottom margin, the writer breaks the pages itself
  const doc = new PDFDocument({ size: 'LETTER', margin: BOOK_MARGIN, bufferPages: false });
  doc.page.margins.bottom = 0;
  doc.on('data', () => undefined);
  let pages = 1;
  doc.on('pageAdded', () => {
    pages++;
    doc.page.margins.bottom = 0;
  });
  return { doc, page: new PageWriter(doc, columns), pages: () => pages };
}

describe('PageWriter', () => {
  it('moves an entry header to the next page when its first line does not fit under it', () => {
    const { doc, page, pages } = writer();
    page.head();
    // room for the header row but not for the line that follows it
    doc.y = BOOK_PAGE_BOTTOM - 14 - 14;
    page.row(['01/01/2026', 'Cabecera del comprobante', ''], {
      bold: true,
      keepWith: [['', 'Primera línea', '10.00']],
    });
    expect(pages()).toBe(2);
  });

  it('keeps the header where it is when it fits together with its first line', () => {
    const { doc, page, pages } = writer();
    page.head();
    doc.y = 200;
    page.row(['01/01/2026', 'Cabecera del comprobante', ''], {
      bold: true,
      keepWith: [['', 'Primera línea', '10.00']],
    });
    expect(pages()).toBe(1);
  });

  it('moves the last line of an entry to the next page when its total would not fit under it, so the total never starts a page', () => {
    const { doc, page, pages } = writer();
    const seen: { text: string; page: number }[] = [];
    const real = doc.text.bind(doc);
    jest.spyOn(doc, 'text').mockImplementation(((text: string, ...rest: unknown[]) => {
      seen.push({ text: String(text), page: pages() });
      return (real as (...a: unknown[]) => PDFKit.PDFDocument)(text, ...rest);
    }) as typeof doc.text);
    page.head();
    // room for the last line but not for the total after it
    doc.y = BOOK_PAGE_BOTTOM - 14 - 14;
    const total = ['', 'Total del comprobante', '30.00'];
    page.row(['', 'Última línea', '30.00'], { keepWith: [total] });
    page.row(total, { bold: true });
    const line = seen.find((entry) => entry.text === 'Última línea');
    const sum = seen.find((entry) => entry.text === 'Total del comprobante');
    expect(line?.page).toBe(2);
    expect(sum?.page).toBe(line?.page);
  });

  it('never leaves the total of an entry alone on a page whatever the position of the last line', () => {
    for (let offset = 10; offset <= 45; offset++) {
      const { doc, page, pages } = writer();
      const seen: { text: string; page: number }[] = [];
      const real = doc.text.bind(doc);
      jest.spyOn(doc, 'text').mockImplementation(((text: string, ...rest: unknown[]) => {
        seen.push({ text: String(text), page: pages() });
        return (real as (...a: unknown[]) => PDFKit.PDFDocument)(text, ...rest);
      }) as typeof doc.text);
      page.head();
      doc.y = BOOK_PAGE_BOTTOM - offset;
      const total = ['', 'Total del comprobante', '30.00'];
      page.row(['', 'Última línea', '30.00'], { keepWith: [total] });
      page.row(total, { bold: true });
      expect(seen.find((entry) => entry.text === 'Total del comprobante')?.page).toBe(seen.find((entry) => entry.text === 'Última línea')?.page);
    }
  });

  it('repeats the title of a block and its carried line on the page it continues on, and stops when the block ends', () => {
    const { doc, page, pages } = writer();
    const texts: string[] = [];
    const real = doc.text.bind(doc);
    jest.spyOn(doc, 'text').mockImplementation(((text: string, ...rest: unknown[]) => {
      texts.push(String(text));
      return (real as (...a: unknown[]) => PDFKit.PDFDocument)(text, ...rest);
    }) as typeof doc.text);
    page.head();
    page.continueWith(() => ({ title: '1.1.1.01 · Caja (continuación)', cells: ['', 'Viene de', '123.00'] }));
    for (let i = 0; i < 120; i++) page.row(['01/01/2026', `Movimiento ${i}`, '1.00']);
    expect(pages()).toBeGreaterThan(1);
    expect(texts.filter((text) => text === '1.1.1.01 · Caja (continuación)').length).toBe(pages() - 1);
    expect(texts).toContain('Viene de');
    page.continueWith(null);
    const before = texts.length;
    for (let i = 0; i < 120; i++) page.row(['01/01/2026', `Otro ${i}`, '1.00']);
    expect(texts.slice(before).filter((text) => text === 'Viene de')).toHaveLength(0);
  });
});

describe('yieldToLoop', () => {
  it('gives up on a client that does not read anything for the stall time', async () => {
    const stuck = { readableLength: 50 * 1024 * 1024, destroyed: false } as unknown as PDFKit.PDFDocument;
    await expect(yieldToLoop(stuck, () => false, 60)).rejects.toBeInstanceOf(ClientStalled);
  });

  it('keeps waiting while the client keeps draining, and returns once the buffer is small', async () => {
    const doc = { readableLength: 4 * 1024 * 1024, destroyed: false } as unknown as {
      readableLength: number;
      destroyed: boolean;
    };
    const timer = setInterval(() => (doc.readableLength -= 1024 * 1024), 15);
    await expect(
      yieldToLoop(doc as unknown as PDFKit.PDFDocument, () => false, 100),
    ).resolves.toBeUndefined();
    clearInterval(timer);
  });

  it('returns at once when the client has left', async () => {
    const stuck = { readableLength: 50 * 1024 * 1024, destroyed: false } as unknown as PDFKit.PDFDocument;
    await expect(yieldToLoop(stuck, () => true, 60)).resolves.toBeUndefined();
  });
});
