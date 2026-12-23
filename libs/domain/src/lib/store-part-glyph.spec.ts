import { storePartGlyph } from './store-part-glyph';

const glyph = (...slugs: string[]) => storePartGlyph(slugs.map((slug) => ({ slug })));

describe('storePartGlyph', () => {
  it('picks the family of the category, from the whole path or from the leaf alone', () => {
    expect(glyph('rodamientos', 'rigidos-de-bolas')).toBe('bearing');
    expect(glyph('rodillos-conicos')).toBe('bearing');
    expect(glyph('retenes-y-sellos')).toBe('seal');
    expect(glyph('correas-y-poleas', 'correas-en-v')).toBe('belt');
    expect(glyph('cadenas-y-pinones')).toBe('chain');
    expect(glyph('lubricantes-y-grasas')).toBe('lubricant');
    expect(glyph('herramientas')).toBe('tool');
    expect(glyph('acoples')).toBe('coupling');
  });

  it('inherits the family of a parent for a category it does not know', () => {
    expect(glyph('retenes-y-sellos', 'de-rueda')).toBe('seal');
  });

  it('is a box for anything else, never a bearing by guess', () => {
    expect(glyph('accesorios')).toBe('box');
    expect(glyph()).toBe('box');
  });
});
