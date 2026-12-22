/**
 * SAMPLE DATA for the Home hero (visual composition only).
 * TODO(S1): replace every constant in this file with data from the store API (featured product, stock, sector counts, contact data).
 * Nothing here is real: figures, brands, prices and the phone number are placeholders to be confirmed with the client.
 */

export const HOME_HEADLINE = {
  title: 'Somos expertos en rodamientos',
} as const;

/** Left panel: "Ficha técnica" of the featured bearing. */
export const HOME_SPEC_PANEL = {
  title: 'Ficha técnica',
  product: '6205-2RS',
  dimensions: [
    { symbol: 'd', label: 'Diámetro interior', value: '25 mm' },
    { symbol: 'D', label: 'Diámetro exterior', value: '52 mm' },
    { symbol: 'B', label: 'Ancho', value: '15 mm' },
  ],
  stock: { level: 'ok' as 'ok' | 'low', text: '24 u. en stock', places: 'Cochabamba' },
} as const;

/** Right panel: "Información" with the featured product, two real spec rows and the add-to-cart action. */
export const HOME_INFO_PANEL = {
  title: 'Información',
  text: 'Rodamiento rígido de bolas con doble sello de caucho: lubricado de por vida, para motores, bombas y transmisiones.',
  specs: [
    { label: 'Velocidad límite', value: '18.000 rpm' },
    { label: 'Carga dinámica C', value: '14,8 kN' },
  ],
  product: { brand: 'SKF', name: '6205-2RS', price: 'Bs 85', link: '/productos', stock: 'En stock' },
  cartLabel: 'Agregar al carrito',
} as const;

export interface SampleSectorCard {
  slug: string;
  photo: 'mineria' | 'automotriz' | 'industria';
  /** The sector name: the card heading, shown as a small label. */
  title: string;
  /** One-line value statement, shown large. */
  subtitle: string;
  /** Visible button label, with the catalog count merged in. */
  ctaLabel: string;
  /** Full accessible name of the card link. */
  ctaAriaLabel: string;
  /** CSS `object-position` that keeps the bearing of the photo visible when the card crops it. */
  photoPosition: string;
}

export const HOME_SECTOR_CARDS: SampleSectorCard[] = [
  {
    slug: 'mineria',
    photo: 'mineria',
    title: 'Minería',
    subtitle: 'Para trabajo pesado, polvo y alta carga.',
    ctaLabel: 'Ver 1.240 productos',
    ctaAriaLabel: 'Ver repuestos de minería, 1.240 productos',
    photoPosition: '78% center',
  },
  {
    slug: 'automotriz',
    photo: 'automotriz',
    title: 'Automotriz',
    subtitle: 'Línea liviana y pesada, por vehículo.',
    ctaLabel: 'Ver 2.870 productos',
    ctaAriaLabel: 'Ver repuestos automotrices, 2.870 productos',
    photoPosition: '72% center',
  },
  {
    slug: 'industria-agro',
    photo: 'industria',
    title: 'Industria y agro',
    subtitle: 'Chumaceras, poleas y equivalencias de marca.',
    ctaLabel: 'Ver 4.200 productos',
    ctaAriaLabel: 'Ver repuestos de industria y agro, 4.200 productos',
    photoPosition: '74% center',
  },
];

/** WhatsApp contact: PLACEHOLDER number (country code + digits, no symbols) until the client confirms it. */
export const HOME_WHATSAPP = { phone: '59170000000', message: 'Hola Rodalaser, quisiera consultar por un repuesto.' } as const;

export interface SampleWhyItem {
  icon: 'branch' | 'truck' | 'invoice' | 'whatsapp';
  title: string;
  description: string;
  /** The item links to WhatsApp (the page builds the wa.me URL). */
  whatsapp?: boolean;
}

/** "Por qué Rodalaser" band under the hero. */
export const HOME_WHY_ITEMS: SampleWhyItem[] = [
  { icon: 'branch', title: '3 sucursales en Cochabamba', description: 'Retira hoy en la más cercana' },
  // PLACEHOLDER: the 24-72 h delivery window is not confirmed; check it with the client before launch
  { icon: 'truck', title: 'Envíos a todo el país', description: 'Despacho en 24–72 h' },
  { icon: 'invoice', title: 'Factura SIAT', description: 'En cada compra, al instante' },
  { icon: 'whatsapp', title: 'Atención por WhatsApp', description: 'Te asesoramos con tu código o medida', whatsapp: true },
];

export interface SampleBrand {
  name: string;
  /** URL slug: the brand page is `/marcas/<slug>`. */
  slug: string;
  /** Logo under `apps/web/public/images/brands/`. Without one the tile draws the name as a text wordmark. */
  logo?: string;
  /** Intrinsic size of the logo file (viewBox or pixels): reserves the box and gives the aspect ratio. */
  logoWidth?: number;
  logoHeight?: number;
  /** Visual balance: multiplies the logo height (compact square marks get < 1). */
  logoScale?: number;
}

/**
 * Brands of the catalog seed (`apps/api/prisma/seed-catalog.ts`, BRANDS).
 * TODO(S1/S8): load them from `GET /store/brands` instead of this sample list.
 *
 * The logo files were taken from Wikimedia Commons (they are the brands' trademarks). TODO(client): confirm that Rodalaser is authorised
 * to use each one, or replace them with the official files from each manufacturer's brand portal (same filenames in
 * `apps/web/public/images/brands/`). They are drawn in one flat white colour, so only the shape of the mark matters.
 */
export const HOME_BRANDS: SampleBrand[] = [
  { name: 'SKF', slug: 'skf', logo: '/images/brands/skf.svg', logoWidth: 275, logoHeight: 66 },
  { name: 'NSK', slug: 'nsk', logo: '/images/brands/nsk.svg', logoWidth: 552, logoHeight: 220 },
  { name: 'FAG', slug: 'fag', logo: '/images/brands/fag.svg', logoWidth: 1024, logoHeight: 343 },
  // INA uses ina-mono.svg: the original ina.svg has white letters on a green diamond, which the one-colour filter turns into a blob,
  // so the mono version cuts the letters out of the diamond (even-odd fill).
  { name: 'INA', slug: 'ina', logo: '/images/brands/ina-mono.svg', logoWidth: 768, logoHeight: 768 },
  { name: 'NTN', slug: 'ntn', logo: '/images/brands/ntn.svg', logoWidth: 300, logoHeight: 108 },
  { name: 'Fersa', slug: 'fersa', logo: '/images/brands/fersa.png', logoWidth: 800, logoHeight: 240 },
  { name: 'Gates', slug: 'gates', logo: '/images/brands/gates.svg', logoWidth: 421, logoHeight: 238, logoScale: 0.9 },
];

/** PROVISIONAL: number of product families, confirm with the client (Phase 0). TODO(S1): take it from the catalog. */
export const HOME_FAMILY_COUNT = 22;
