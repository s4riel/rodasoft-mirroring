/**
 * Plain-Spanish glossary of the product datasheet (HU-WEB-04). Pure functions: a text is only produced for a known value of the
 * catalog's fields; anything else returns null and the page shows the raw value. Nothing here claims that a part fits a machine or a
 * vehicle. The texts are listed for the client's review in `docs/plans/store/S3b-clarity.md`.
 */
import type { StoreSpec } from './store-product-detail';

const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

type Rule = readonly [RegExp, string];

/** Explanations per field key; the first rule that matches the normalised value wins. */
const RULES: Readonly<Record<string, readonly Rule[]>> = {
  seal: [
    [/^2rs\b(?!.*sin contacto)/, '2RS: tapas de goma en ambos lados que rozan el anillo. Protegen del polvo y el agua.'],
    [/^ddu\b(?!.*sin contacto)/, 'DDU: tapas de goma de contacto en ambos lados (nombre de NSK). Protegen del polvo y el agua.'],
    [/^2z\b|^zz\b/, '2Z: tapas metálicas en ambos lados que no rozan. Frenan el polvo y las partículas, pero no el agua.'],
    [/^abierto$/, 'Sin tapas: se engrasa o lubrica desde el equipo y necesita un lugar limpio.'],
  ],
  internalClearance: [
    [/^c2$/, 'Juego menor que el normal: para montajes que piden poca holgura.'],
    [/^cn\b/, 'Juego normal: la pequeña holgura interna estándar, la de la mayoría de los usos.'],
    [/^c3$/, 'Juego mayor que el normal: deja espacio para cuando el rodamiento se calienta o va muy ajustado. No lo cambies por uno normal sin consultar.'],
    [/^c4$/, 'Juego mayor que C3: para temperaturas altas o ajustes muy apretados. No lo cambies sin consultar.'],
  ],
  toleranceClass: [
    [/^p0\b/, 'Precisión de fabricación estándar (P0 o ABEC 1), la adecuada para la mayoría de los usos.'],
    [/^p6\b/, 'Precisión mayor que la estándar (P6 o ABEC 3).'],
    [/^p5\b/, 'Alta precisión (P5 o ABEC 5), para equipos que giran muy rápido o con mucha exactitud.'],
  ],
  cage: [
    [/^acero/, 'La jaula separa las piezas que ruedan. La de acero es la más común.'],
    [/^poliamida$/, 'Jaula de plástico técnico: liviana y silenciosa. No es para temperaturas muy altas.'],
    [/^laton$/, 'Jaula de latón: resistente, para trabajo exigente y con vibración.'],
  ],
  boreType: [
    [/^cilindrico$/, 'Agujero recto: entra en un eje liso del mismo diámetro.'],
    [/^conico$/, 'Agujero en cono: se monta en un eje cónico o con un manguito.'],
  ],
  material: [
    [/^acero cromo/, 'El acero habitual de los rodamientos: duro y resistente al desgaste. No es inoxidable.'],
    [/^nbr\b/, 'Goma nitrilo (NBR): resiste aceites y grasas, para uso general.'],
    [/^fkm\b|viton/, 'Goma FKM (Viton): resiste más calor y más químicos que la goma nitrilo.'],
  ],
  rows: [
    [/^1$/, 'Una sola fila de bolas o rodillos.'],
    [/^2$/, 'Dos filas de bolas o rodillos: reparten más la carga.'],
  ],
  spring: [
    [/^si$/, 'Un resorte aprieta el labio contra el eje para que no se escape el aceite.'],
    [/^no$/, 'Sin resorte: el labio aprieta solo por la forma de la goma.'],
  ],
  lipType: [[/^labio simple con resorte$/, 'Un borde de goma que abraza el eje, ayudado por un resorte.']],
  lubricant: [[/^grasa de litio$/, 'Grasa de uso general.']],
  mainMeasure: [[/^nlgi 2$/, 'NLGI 2 es la consistencia de grasa más usada: ni muy blanda ni muy dura.']],
};

/** Fields whose text does not depend on the value: it says what the number means. */
const FIELD_TEXTS: Readonly<Record<string, string>> = {
  series: 'Código de la serie: indica qué tan robusto es para un mismo diámetro interior.',
  minRadius: 'Redondeo de los bordes: el escalón del eje debe tener un redondeo menor para que asiente bien.',
  dynamicLoad: 'C: referencia de la fuerza que soporta girando. Sirve para calcular cuánto dura, no es la carga de trabajo recomendada.',
  staticLoad: 'C₀: referencia de la fuerza que aguanta detenido sin quedar marcado.',
  limitingSpeed: 'Vueltas por minuto que no conviene pasar. El límite real depende de la carga, la grasa y la temperatura.',
  temperature: 'Temperaturas entre las que trabaja bien.',
  maxTemperature: 'Temperatura más alta que soporta.',
};

export function explainStoreSpec(key: string, value: string): string | null {
  const text = plain(value);
  if (!text) return null;
  // a measure or temperature is only explained when it really is a number
  if (key in FIELD_TEXTS) return /\d/.test(text) ? FIELD_TEXTS[key] : null;
  return RULES[key]?.find(([pattern]) => pattern.test(text))?.[1] ?? null;
}

/** Fields a buyer needs to choose; the rest goes under "Ver datos técnicos". */
const ESSENTIAL = new Set([
  'seal',
  'internalClearance',
  'temperature',
  'maxTemperature',
  'material',
  'boreType',
  'lipType',
  'spring',
  'mainMeasure',
  'model',
  'capacity',
  'technicalNotes',
]);

export interface ExplainedSpec extends StoreSpec {
  help: string | null;
}

export function groupStoreSpecs(specs: readonly StoreSpec[]): { essential: ExplainedSpec[]; advanced: ExplainedSpec[] } {
  const explained = specs.map((spec) => ({ ...spec, help: explainStoreSpec(spec.key, spec.value) }));
  return { essential: explained.filter((s) => ESSENTIAL.has(s.key)), advanced: explained.filter((s) => !ESSENTIAL.has(s.key)) };
}

/** What a part of a category is for, by the category's URL slug. General on purpose. */
const PURPOSES: Readonly<Record<string, string>> = {
  rodamientos: 'Permite que un eje gire con poco roce.',
  'rigidos-de-bolas': 'Permite que un eje gire con poco roce. Aguanta sobre todo peso de costado al eje y también algo de empuje a lo largo.',
  'rodillos-cilindricos': 'Permite que un eje gire soportando mucho peso de costado al eje.',
  'rodillos-conicos': 'Permite que un eje gire soportando peso de costado y empuje a lo largo a la vez. Suele montarse de a dos, enfrentados.',
  'esfericos-de-rodillos': 'Para cargas muy pesadas, y tolera que el eje quede un poco desalineado.',
  'oscilantes-de-bolas': 'Permite que un eje gire aunque quede un poco desalineado.',
  'contacto-angular': 'Permite girar soportando peso de costado y empuje a lo largo en un sentido.',
  'axiales-de-bolas': 'Soporta el empuje a lo largo del eje.',
  agujas: 'Soporta peso de costado al eje ocupando muy poco espacio.',
  rotulas: 'Articulación que permite movimientos de vaivén e inclinación.',
  'ruedas-y-cubos': 'Rodamientos para el giro de ruedas y cubos.',
  embrague: 'Rodamientos que trabajan en el conjunto del embrague.',
  'poleas-y-tensores': 'Rodamientos para poleas y tensores de correas.',
  direccion: 'Rodamientos para mecanismos de dirección.',
  'retenes-y-sellos': 'Evita que se escape el aceite o la grasa y que entre suciedad alrededor de un eje que gira.',
  'chumaceras-y-soportes': 'Soporte que sostiene un rodamiento y se atornilla a la estructura.',
  manguitos: 'Sirve para fijar un rodamiento sobre un eje liso.',
  'crucetas-y-tricetas': 'Transmite el giro entre ejes que forman un ángulo.',
  'correas-y-poleas': 'Transmite el giro de un eje a otro.',
  'correas-en-v': 'Transmite el giro entre poleas con canal en V.',
  'correas-dentadas': 'Transmite el giro entre poleas dentadas sin resbalar.',
  'cadenas-y-pinones': 'Transmite el giro de un eje a otro sin resbalar.',
  'lubricantes-y-grasas': 'Reduce el roce y el desgaste, y protege las piezas.',
  herramientas: 'Herramienta para el taller.',
  acoples: 'Une dos ejes para pasar el giro de uno al otro.',
};

/** The most specific category that has a text; `path` goes from the root to the product's category. */
export function storePurpose(path: readonly { slug: string }[]): string | null {
  for (let i = path.length - 1; i >= 0; i--) {
    const text = PURPOSES[path[i].slug];
    if (text) return text;
  }
  return null;
}

/** "Sealed or not", from the `seal` field (bearings only); null when the value is unknown or there is none. */
export function sealAnswer(specs: readonly StoreSpec[]): string | null {
  const value = plain(specs.find((s) => s.key === 'seal')?.value ?? '');
  if (/^(2rs|ddu)\b/.test(value)) return 'Sí, con tapas de goma en ambos lados';
  if (/^(2z|zz)\b/.test(value)) return 'Con tapas metálicas en ambos lados (no frenan el agua)';
  return value === 'abierto' ? 'No, es abierto' : null;
}

/** "De -30 a 110 °C" or "Hasta 100 °C", from the two temperature fields. */
export function temperatureAnswer(specs: readonly StoreSpec[]): string | null {
  const range = specs.find((s) => s.key === 'temperature')?.value.trim();
  const match = range ? /^(-?\d+)\s*(?:a|…|\/)\s*\+?(-?\d+)/i.exec(range) : null;
  if (match) return `De ${match[1]} a ${match[2]} °C`;
  const max = specs.find((s) => s.key === 'maxTemperature')?.value.trim();
  const number = max ? /^(\d+)\s*(?:°C)?$/.exec(max) : null;
  return number ? `Hasta ${number[1]} °C` : null;
}

/** The illustrative 3D model is a single-row deep groove ball bearing: it is only shown for that kind of part. */
export function isDeepGrooveBallBearing(categoryPath: readonly { slug: string }[], specs: readonly StoreSpec[]): boolean {
  if (categoryPath.at(-1)?.slug !== 'rigidos-de-bolas') return false;
  const rows = specs.find((s) => s.key === 'rows')?.value.trim();
  return rows === undefined || rows === '1';
}
