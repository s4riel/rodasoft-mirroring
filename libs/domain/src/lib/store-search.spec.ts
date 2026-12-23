import { compactSearchCode, normalizeSearchText, parseStoreSearch, searchWords, storeEquivalentDifferences, storeMeasuresConflict, describeStoreSearch, isCorrectableWord, relaxStoreSearch, type RelaxedStoreSearch } from './store-search';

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

describe('forgiving search', () => {
  const words = (q: string) => relaxStoreSearch(q)?.words;

  it.each(['ruleman 6205', 'Rulimán 6205', 'rodaje 6205', 'balinera 6205', 'cojinete 6205'])('reads "%s" as a bearing', (q) => {
    expect(words(q)).toEqual(['rodamiento', '6205']);
  });

  it.each([
    ['rodamiento sellado', 'rubber'],
    ['rodamiento con tapa de goma', 'rubber'],
    ['rodamiento blindado', 'metal'],
    ['rodamiento con tapas metálicas', 'metal'],
    ['rodamiento con tapa', 'closed'],
    ['rodamiento abierto', 'open'],
  ])('reads the seal of "%s"', (q, seal) => {
    expect(relaxStoreSearch(q)).toMatchObject({ words: ['rodamiento'], seal });
  });

  it.each(['25 mm', '25mm', '25 milímetros'])('reads the single measure "%s"', (q) => {
    expect(relaxStoreSearch(q)).toMatchObject({ words: [], measure: 25 });
  });

  it('keeps the words next to a measure and drops the filler', () => {
    expect(relaxStoreSearch('rodamiento de 25,4 mm')).toMatchObject({ words: ['rodamiento'], measure: 25.4 });
    expect(words('rodamiento de rueda')).toEqual(['rodamiento', 'rueda']);
    expect(words('bomba de agua')).toEqual(['bomba', 'agua']);
  });

  it('leaves alone what it cannot improve', () => {
    for (const q of ['alternador', '6205', '6205-2RS', 'rodamiento', '25x52x15', 'de', 'constructor']) expect(relaxStoreSearch(q)).toBeNull();
  });

  it('says what it searched for', () => {
    expect(describeStoreSearch(relaxStoreSearch('ruleman 6205') as RelaxedStoreSearch)).toBe('rodamiento 6205');
    expect(describeStoreSearch(relaxStoreSearch('25 mm') as RelaxedStoreSearch)).toBe('medida de 25 mm');
    expect(describeStoreSearch(relaxStoreSearch('ruleman blindado') as RelaxedStoreSearch)).toContain('2Z');
  });

  it('never tries to correct a code or a short word', () => {
    expect(isCorrectableWord('rodamineto')).toBe(true);
    expect(isCorrectableWord('62o5x')).toBe(false);
    expect(isCorrectableWord('skf')).toBe(false);
  });
});
