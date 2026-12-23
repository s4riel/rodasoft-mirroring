/**
 * Which drawing stands in for a product without a photo (HU-WEB-04): one per family, so a seal or a belt is never shown as a bearing.
 * Pure. Cards only know their own category and the product page knows the whole path, so both are listed by URL slug.
 */
export type StorePartGlyph = 'bearing' | 'seal' | 'belt' | 'chain' | 'lubricant' | 'tool' | 'coupling' | 'box';

const FAMILIES: Readonly<Record<Exclude<StorePartGlyph, 'box'>, readonly string[]>> = {
  bearing: [
    'rodamientos',
    'rigidos-de-bolas',
    'rodillos-cilindricos',
    'rodillos-conicos',
    'esfericos-de-rodillos',
    'oscilantes-de-bolas',
    'contacto-angular',
    'axiales-de-bolas',
    'agujas',
    'rotulas',
    'ruedas-y-cubos',
    'embrague',
    'poleas-y-tensores',
    'direccion',
    'aplicaciones-especiales',
    'kits-y-juegos',
    'especiales',
  ],
  seal: ['retenes-y-sellos'],
  belt: ['correas-y-poleas', 'correas-en-v', 'correas-dentadas'],
  chain: ['cadenas-y-pinones'],
  lubricant: ['lubricantes-y-grasas'],
  tool: ['herramientas'],
  coupling: ['acoples'],
};

/** `path` goes from the root to the product's category; the most specific known slug wins, anything else is a box. */
export function storePartGlyph(path: readonly { slug: string }[]): StorePartGlyph {
  for (let i = path.length - 1; i >= 0; i--) {
    for (const [glyph, slugs] of Object.entries(FAMILIES)) {
      if (slugs.includes(path[i].slug)) return glyph as StorePartGlyph;
    }
  }
  return 'box';
}
