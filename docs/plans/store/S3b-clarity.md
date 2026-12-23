# S3b · Clarity: a store anyone can use

Stories: HU-WEB-01 (partial), HU-WEB-04, HU-WEB-18. Builds on S1, S2 and S3. The cart (S4) comes next.

## Pieces

| # | What | Where |
|---|------|-------|
| 1 | Plain-Spanish datasheet: "En simple", explained specs, "Ver datos técnicos" (`<details>`, in the server HTML) | `libs/domain/store-glossary.ts`, `rs-spec-list`; the API adds `key` to each spec |
| 2 | "¿Es este tu rodamiento?": d/D/B match per measure, ±0.3 mm, link to the size filters | `libs/domain/store-measures.ts`, `rs-measure-check` |
| 3 | Guide "Encuentra tu rodamiento" (Home, catalog, empty search); works without JavaScript (radio buttons and GET forms) | `rs-bearing-guide` |
| 4 | Forgiving search, only when the exact search finds no product: filler words, synonyms, seal words, one measure, typos | `store-search.ts` (`relaxStoreSearch`), `apps/api/.../store/search` |
| 5 | Workshop background and workbench scene, "Retíralo en nuestra tienda" | `rs-workshop-scene`, `apps/web/src/styles.scss` |
| 6 | Illustrative 3D view (rigid ball bearings only), measures that draw themselves, reveal and microinteractions | `apps/web/src/app/shared/bearing-3d` |
| 7 | Home: real featured product, no internal texts | `pages/home` |

## Rules

- The glossary only explains known values of our data. An unknown value shows as it is, without an invented text.
- "Para qué sirve" comes from the category, in general terms; never a machine or vehicle fit.
- Search: queries that find products today keep their results and order. The corrected words come only from published
  products, their brands and categories, so a hidden code cannot be discovered. Words with digits are never corrected.
- Words such as "alternador" or "bomba de agua" have no fitment data: the empty state offers the guide and WhatsApp.

## Product page layout and data

- From `md` up, two independent columns: picture, measures and check on the left; buy box, "En simple" and specs on the right.
- `bearing.glb` (and on the Home `env.hdr`) weigh megabytes. The product page never downloads `env.hdr`, and below `md`, with data saver or
  with reduced motion it downloads the model only on "Ver en 3D".

- A product without a photo shows a drawing of its family (`storePartGlyph`, from the category), never a bearing for a seal or a belt.
- The page follows the order of a phone in the document (picture, buy box, measures, check, specs); on a wide screen a grid makes the two
  columns.

## Texts for the client to review (Spanish, as shown in the store)

Source: `libs/domain/src/lib/store-glossary.ts`. A value that is not listed shows as it is, without explanation.

### Explanations of the datasheet

| Field | Value | Text |
|---|---|---|
| Sello | 2RS | 2RS: tapas de goma en ambos lados que rozan el anillo. Protegen del polvo y el agua. |
| Sello | DDU | DDU: tapas de goma de contacto en ambos lados (nombre de NSK). Protegen del polvo y el agua. |
| Sello | 2Z / ZZ | 2Z: tapas metálicas en ambos lados que no rozan. Frenan el polvo y las partículas, pero no el agua. |
| Sello | Abierto | Sin tapas: se engrasa o lubrica desde el equipo y necesita un lugar limpio. |
| Juego interno | C2 | Juego menor que el normal: para montajes que piden poca holgura. |
| Juego interno | CN | Juego normal: la pequeña holgura interna estándar, la de la mayoría de los usos. |
| Juego interno | C3 | Juego mayor que el normal: deja espacio para cuando el rodamiento se calienta o va muy ajustado. No lo cambies por uno normal sin consultar. |
| Juego interno | C4 | Juego mayor que C3: para temperaturas altas o ajustes muy apretados. No lo cambies sin consultar. |
| Clase de tolerancia | P0 | Precisión de fabricación estándar (P0 o ABEC 1), la adecuada para la mayoría de los usos. |
| Clase de tolerancia | P6 | Precisión mayor que la estándar (P6 o ABEC 3). |
| Clase de tolerancia | P5 | Alta precisión (P5 o ABEC 5), para equipos que giran muy rápido o con mucha exactitud. |
| Jaula | Acero | La jaula separa las piezas que ruedan. La de acero es la más común. |
| Jaula | Poliamida | Jaula de plástico técnico: liviana y silenciosa. No es para temperaturas muy altas. |
| Jaula | Latón | Jaula de latón: resistente, para trabajo exigente y con vibración. |
| Agujero | Cilíndrico | Agujero recto: entra en un eje liso del mismo diámetro. |
| Agujero | Cónico | Agujero en cono: se monta en un eje cónico o con un manguito. |
| Material | Acero cromo | El acero habitual de los rodamientos: duro y resistente al desgaste. No es inoxidable. |
| Material | NBR | Goma nitrilo (NBR): resiste aceites y grasas, para uso general. |
| Material | FKM / Viton | Goma FKM (Viton): resiste más calor y más químicos que la goma nitrilo. |
| Hileras | 1 | Una sola fila de bolas o rodillos. |
| Hileras | 2 | Dos filas de bolas o rodillos: reparten más la carga. |
| Resorte | Sí | Un resorte aprieta el labio contra el eje para que no se escape el aceite. |
| Resorte | No | Sin resorte: el labio aprieta solo por la forma de la goma. |
| Labio | Labio simple con resorte | Un borde de goma que abraza el eje, ayudado por un resorte. |
| Lubricante | Grasa de litio | Grasa de uso general. |
| Medida principal | NLGI 2 | NLGI 2 es la consistencia de grasa más usada: ni muy blanda ni muy dura. |
| Serie | (con número) | Código de la serie: indica qué tan robusto es para un mismo diámetro interior. |
| Radio mínimo | (con número) | Redondeo de los bordes: el escalón del eje debe tener un redondeo menor para que asiente bien. |
| Carga dinámica C | (con número) | C: referencia de la fuerza que soporta girando. Sirve para calcular cuánto dura, no es la carga de trabajo recomendada. |
| Carga estática C₀ | (con número) | C₀: referencia de la fuerza que aguanta detenido sin quedar marcado. |
| Velocidad límite | (con número) | Vueltas por minuto que no conviene pasar. El límite real depende de la carga, la grasa y la temperatura. |
| Temperatura | (con número) | Temperaturas entre las que trabaja bien. |
| Temperatura máxima | (con número) | Temperatura más alta que soporta. |

### "¿Es sellado?"

2RS or DDU: "Sí, con tapas de goma en ambos lados". 2Z or ZZ: "Con tapas metálicas en ambos lados (no frenan el agua)".
Open: "No, es abierto". Anything else: the row is not shown.

### "¿Para qué sirve?" (by category)

| Category | Text |
|---|---|
| `rodamientos` | Permite que un eje gire con poco roce. |
| `rigidos-de-bolas` | Permite que un eje gire con poco roce. Aguanta sobre todo peso de costado al eje y también algo de empuje a lo largo. |
| `rodillos-cilindricos` | Permite que un eje gire soportando mucho peso de costado al eje. |
| `rodillos-conicos` | Permite que un eje gire soportando peso de costado y empuje a lo largo a la vez. Suele montarse de a dos, enfrentados. |
| `esfericos-de-rodillos` | Para cargas muy pesadas, y tolera que el eje quede un poco desalineado. |
| `oscilantes-de-bolas` | Permite que un eje gire aunque quede un poco desalineado. |
| `contacto-angular` | Permite girar soportando peso de costado y empuje a lo largo en un sentido. |
| `axiales-de-bolas` | Soporta el empuje a lo largo del eje. |
| `agujas` | Soporta peso de costado al eje ocupando muy poco espacio. |
| `rotulas` | Articulación que permite movimientos de vaivén e inclinación. |
| `ruedas-y-cubos` | Rodamientos para el giro de ruedas y cubos. |
| `embrague` | Rodamientos que trabajan en el conjunto del embrague. |
| `poleas-y-tensores` | Rodamientos para poleas y tensores de correas. |
| `direccion` | Rodamientos para mecanismos de dirección. |
| `retenes-y-sellos` | Evita que se escape el aceite o la grasa y que entre suciedad alrededor de un eje que gira. |
| `chumaceras-y-soportes` | Soporte que sostiene un rodamiento y se atornilla a la estructura. |
| `manguitos` | Sirve para fijar un rodamiento sobre un eje liso. |
| `crucetas-y-tricetas` | Transmite el giro entre ejes que forman un ángulo. |
| `correas-y-poleas` | Transmite el giro de un eje a otro. |
| `correas-en-v` | Transmite el giro entre poleas con canal en V. |
| `correas-dentadas` | Transmite el giro entre poleas dentadas sin resbalar. |
| `cadenas-y-pinones` | Transmite el giro de un eje a otro sin resbalar. |
| `lubricantes-y-grasas` | Reduce el roce y el desgaste, y protege las piezas. |
| `herramientas` | Herramienta para el taller. |
| `acoples` | Une dos ejes para pasar el giro de uno al otro. |

## Search: words understood

Only when the exact search finds no product.

- Bearing: ruleman, rulimán, rodaje, balinera, rolinera, cojinete (and plurals).
- Belts and sprockets: banda, faja → correa; sprocket, catalina → piñón.
- Plurals: rodamientos, retenes, correas, grasas, cadenas, poleas.
- Seals: "sellado" and "con goma" → 2RS / DDU; "blindado" and "tapas metálicas" → 2Z / ZZ; "con tapas" → either; "abierto", "sin tapas" → open.
- One measure with its unit ("25 mm"): any of d, D or B.
- Ignored: de, del, para, el, la, los, las, un, una, unos, unas, y, mi, por, en, busco, necesito, quiero, precio.
- Typos: words of 5 letters or more, without digits.

## Photos the client can supply

Today both scenes crop `images/home/workshop-bg.{avif,webp}`. To replace one, put the files in
`apps/web/public/images/store/` and change its variables in `apps/web/src/styles.scss` (`--scene-photo-*` and `-position`).

| Shot | Files | Size | Notes |
|---|---|---|---|
| Shelves with boxed parts, wide, no people or other companies' logos | `shelves.avif`, `shelves.webp` | 1920 × 1080 px, under 120 KB | Dimmed about 75 % behind text; used in catalog, search and pickup |
| Empty steel workbench seen slightly from above, with side light | `bench.avif`, `bench.webp` | 1600 × 1200 px (4:3), under 100 KB | The part photo sits in the centre; keep it clear |
| Each product on a plain light or transparent background | uploaded in the ERP | 1600 × 1600 px | Real photos come before the 3D view |

## Decisions to confirm

- Caliper tolerance: ±0.3 mm is a match, up to 1 mm "close"; beyond that, no match.
- A rigid ball bearing without photos opens on the 3D view, labelled as illustrative.
- The Home hero offers "Ver producto" instead of adding to a cart that does not exist yet.
- The sector card subtitle no longer says "por vehículo".
- The demo seed says "DDU (goma, sin contacto)", which is wrong (NSK DDU is a contact seal; VV is the non-contact one). The data was not
  changed; that value gets no explanation until it is corrected.
