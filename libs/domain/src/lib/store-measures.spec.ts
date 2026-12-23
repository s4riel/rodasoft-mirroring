import { checkMeasures, compareMeasure, parseMeasureInput, searchMeasures } from './store-measures';

describe('store measures', () => {
  it('reads millimetres with a comma or a dot', () => {
    expect(parseMeasureInput(' 25 ')).toBe(25);
    expect(parseMeasureInput('25,4')).toBe(25.4);
    expect(parseMeasureInput('16.25 mm')).toBe(16.25);
    for (const bad of ['', 'abc', '-5', '0', '25,4,1', '99999', '1/2']) expect(parseMeasureInput(bad)).toBeNull();
  });

  it('allows the error of a caliper reading, not the next size', () => {
    expect(compareMeasure(25.3, 25)).toBe('match');
    expect(compareMeasure(24.7, 25)).toBe('match');
    expect(compareMeasure(25.4, 25)).toBe('close');
    expect(compareMeasure(26, 25)).toBe('close');
    expect(compareMeasure(30, 25)).toBe('differs');
  });

  const product = { d: 25, D: 52, B: 15 };

  it('matches only when every measure of the product agrees', () => {
    expect(checkMeasures(product, { d: 25.1, D: 51.9, B: 15 }).result).toBe('match');
    expect(checkMeasures(product, { d: 25 }).result).toBe('incomplete');
    expect(checkMeasures(product, {}).result).toBe('incomplete');
    const wrong = checkMeasures(product, { d: 25, D: 62 });
    expect(wrong.result).toBe('mismatch');
    expect(wrong.verdicts).toEqual({ d: 'match', D: 'differs' });
  });

  it('ignores a measure the product does not have', () => {
    expect(checkMeasures({ d: 25, D: 52, B: null }, { d: 25, D: 52, B: 9 }).result).toBe('match');
  });

  it('rounds a reading next to a whole millimetre before searching', () => {
    expect(searchMeasures({ d: 24.9, D: 52.1, B: 16.25 })).toEqual({ d: 25, D: 52, B: 16.25 });
    expect(searchMeasures({ d: 25.4, B: null })).toEqual({ d: 25.4 });
  });
});
