import { productSlug, slugify } from './store';

describe('slugify', () => {
  it('lowercases, strips accents and joins words with dashes', () => {
    expect(slugify('Rodamiento Rígido de Bolas 6204-2RS')).toBe('rodamiento-rigido-de-bolas-6204-2rs');
    expect(slugify('  Ñandú / Cojinete  ')).toBe('nandu-cojinete');
  });

  it('returns an empty string when nothing is usable', () => {
    expect(slugify('***')).toBe('');
  });
});

describe('productSlug', () => {
  it('appends the sku so two products with the same name differ', () => {
    expect(productSlug('Rodamiento 6204', 'RL-000001')).toBe('rodamiento-6204-rl-000001');
    expect(productSlug('Rodamiento 6204', 'RL-000002')).not.toBe(productSlug('Rodamiento 6204', 'RL-000001'));
  });

  it('works with an empty name', () => {
    expect(productSlug('', 'RL-000003')).toBe('rl-000003');
  });
});
