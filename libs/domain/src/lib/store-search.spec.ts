import { compactSearchCode, normalizeSearchText, parseStoreSearch, searchWords, storeEquivalentDifferences, storeMeasuresConflict } from './store-search';

describe('parseStoreSearch', () => {
  it.each(['25x52x15', '25 x 52 x 15', '25X52X15', '25*52*15', '25×52×15', '25 52 15', '25x52x15 mm', '  25   52  15 '])('reads the size of "%s"', (q) => {
    expect(parseStoreSearch(q).size).toEqual({ d: 25, D: 52, B: 15 });
  });

  it.each(['25.4x52x15.5', '25,4x52x15,5', '25,4 52 15,5', '25.4*52*15.5'])('reads decimals with point or comma: "%s"', (q) => {
    expect(parseStoreSearch(q).size).toEqual({ d: 25.4, D: 52, B: 15.5 });
  });

  it('reads two measures as d and D', () => {
    expect(parseStoreSearch('25x52').size).toEqual({ d: 25, D: 52 });
  });

  it('keeps the words around a size', () => {
    expect(parseStoreSearch('Rodamiento 25x52x15 SKF').restWords).toEqual(['rodamiento', 'skf']);
  });

  it('treats a size written with spaces as only a size', () => {
    expect(parseStoreSearch('25 52 15')).toMatchObject({ code: '', words: [] });
  });

  it.each(['6205', '6205-2RS', '6205 2', 'NU205', '22x', 'x52', 'SKF 6205', '1/2x3'.replace('x', '-')])('does not read a size in "%s"', (q) => {
    expect(parseStoreSearch(q).size).toBeNull();
  });

  it('matches codes with or without dashes and spaces', () => {
    expect(parseStoreSearch('6205-2RS').code).toBe('62052rs');
    expect(parseStoreSearch('6205 2rs').code).toBe('62052rs');
    expect(compactSearchCode('62052RS')).toBe('62052rs');
  });

  it('ignores accents and case', () => {
    expect(normalizeSearchText('  RETÉN   Agrícola Ñ ')).toBe('reten agricola n');
  });

  it('never yields wildcard characters', () => {
    expect(searchWords("%_'; DROP TABLE products --")).toEqual(['drop', 'table', 'products']);
    expect(parseStoreSearch('%%__').words).toEqual([]);
  });

  it('cuts a very long query', () => {
    expect(parseStoreSearch('a'.repeat(500)).code).toHaveLength(80);
  });
});

describe('equivalent differences', () => {
  const bearing = (brand: string, d: number | null, B = 15) => ({ brand: { name: brand }, dimensions: d === null ? null : { d, D: 52, B } });

  it('lists the brand and the measures that differ', () => {
    expect(storeEquivalentDifferences(bearing('SKF', 25), bearing('NSK', 25, 16))).toEqual([
      { key: 'brand', source: 'SKF', other: 'NSK' },
      { key: 'B', source: '15', other: '16' },
    ]);
  });

  it('reports a conflict only when both have the measure', () => {
    expect(storeMeasuresConflict(bearing('SKF', 25).dimensions, bearing('NSK', 30).dimensions)).toBe(true);
    expect(storeMeasuresConflict(bearing('SKF', 25).dimensions, bearing('NSK', null).dimensions)).toBe(false);
  });
});
