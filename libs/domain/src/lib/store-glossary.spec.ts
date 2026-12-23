import { explainStoreSpec, groupStoreSpecs, isDeepGrooveBallBearing, sealAnswer, storePurpose, temperatureAnswer } from './store-glossary';

const spec = (key: string, value: string) => ({ key, label: key, value });

describe('store glossary', () => {
  it.each([
    ['seal', '2RS (goma, contacto)', 'goma'],
    ['seal', '2Z (metálico)', 'metálicas'],
    ['seal', 'Abierto', 'Sin tapas'],
    ['internalClearance', 'CN (normal)', 'Juego normal'],
    ['internalClearance', 'C3', 'mayor que el normal'],
    ['toleranceClass', 'P0 · ABEC 1', 'estándar'],
    ['dynamicLoad', '17,8 kN', 'girando'],
    ['staticLoad', '10.8 kN', 'detenido'],
    ['cage', 'Latón', 'latón'],
    ['material', 'FKM (Viton)', 'Viton'],
  ])('explains %s "%s"', (key, value, expected) => {
    expect(explainStoreSpec(key, value)).toContain(expected);
  });

  it.each([
    ['seal', 'VV (laberinto)'],
    ['seal', 'DDU (goma, sin contacto)'],
    ['internalClearance', 'C5'],
    ['material', 'Caucho EPDM con cuerda de poliéster'],
    ['dynamicLoad', 'consultar'],
    ['color', 'rojo'],
    ['seal', '  '],
  ])('invents nothing for %s "%s"', (key, value) => {
    expect(explainStoreSpec(key, value)).toBeNull();
  });

  it('keeps the choosing facts visible and the rest as technical data', () => {
    const { essential, advanced } = groupStoreSpecs([spec('seal', 'Abierto'), spec('dynamicLoad', '17 kN'), spec('rows', '1'), spec('weight', '0,13 kg')]);
    expect(essential.map((s) => s.key)).toEqual(['seal']);
    expect(advanced.map((s) => s.key)).toEqual(['dynamicLoad', 'rows', 'weight']);
  });

  it('takes the purpose from the most specific category, and says nothing for an unknown one', () => {
    expect(storePurpose([{ slug: 'rodamientos' }, { slug: 'rodillos-conicos' }])).toContain('de a dos');
    expect(storePurpose([{ slug: 'rodamientos' }, { slug: 'especiales' }])).toBe('Permite que un eje gire con poco roce.');
    expect(storePurpose([{ slug: 'repuestos-varios' }])).toBeNull();
  });

  it('answers sealed and temperature only from known values', () => {
    expect(sealAnswer([spec('seal', '2RS (goma, contacto)')])).toContain('goma');
    expect(sealAnswer([spec('seal', 'Abierto')])).toBe('No, es abierto');
    expect(sealAnswer([spec('material', 'x')])).toBeNull();
    expect(temperatureAnswer([spec('temperature', '-30 a 110 °C')])).toBe('De -30 a 110 °C');
    expect(temperatureAnswer([spec('maxTemperature', '100 °C')])).toBe('Hasta 100 °C');
    expect(temperatureAnswer([spec('temperature', 'alta')])).toBeNull();
  });

  it('shows the 3D model only for single-row deep groove ball bearings', () => {
    const path = [{ slug: 'rodamientos' }, { slug: 'rigidos-de-bolas' }];
    expect(isDeepGrooveBallBearing(path, [spec('rows', '1')])).toBe(true);
    expect(isDeepGrooveBallBearing(path, [])).toBe(true);
    expect(isDeepGrooveBallBearing(path, [spec('rows', '2')])).toBe(false);
    expect(isDeepGrooveBallBearing([{ slug: 'rodamientos' }, { slug: 'rodillos-conicos' }], [])).toBe(false);
    expect(isDeepGrooveBallBearing([{ slug: 'retenes-y-sellos' }], [])).toBe(false);
  });
});
