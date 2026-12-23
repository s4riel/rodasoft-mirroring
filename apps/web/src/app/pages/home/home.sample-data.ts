/**
 * Design copy and logo files of the Home. The featured bearing, the sector counts, the brands strip and the family count come from
 * the store API. The phone number and the delivery window are placeholders to be confirmed with the client.
 */

export const HOME_HEADLINE = {
  title: 'Somos expertos en rodamientos',
} as const;

export interface SampleSectorCard {
  slug: string;
  /** Slugs of the store sectors (`GET /store/sectors`) whose products the card counts and links to. */
  sectorSlugs: string[];
  photo: 'mineria' | 'automotriz' | 'industria';
  /** The sector name: the card heading, shown as a small label. */
  title: string;
  /** One-line value statement, shown large. */
  subtitle: string;
  /** CSS `object-position` that keeps the bearing of the photo visible when the card crops it. */
  photoPosition: string;
}

export const HOME_SECTOR_CARDS: SampleSectorCard[] = [
  {
    slug: 'mineria',
    sectorSlugs: ['mineria'],
    photo: 'mineria',
    title: 'Minería',
    subtitle: 'Para trabajo pesado, polvo y alta carga.',
    photoPosition: '78% center',
  },
  {
    slug: 'automotriz',
    sectorSlugs: ['automotriz'],
    photo: 'automotriz',
    title: 'Automotriz',
    subtitle: 'Línea liviana y pesada.',
    photoPosition: '72% center',
  },
  {
    slug: 'industria-agro',
    sectorSlugs: ['industria', 'agricola'],
    photo: 'industria',
    title: 'Industria y agro',
    subtitle: 'Chumaceras, poleas y equivalencias de marca.',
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

/** Logo files of the brands strip, by brand slug. The brands themselves come from `GET /store/brands`; a brand without a file here is drawn as a text wordmark. */
export interface BrandLogo {
  /** Logo under `apps/web/public/images/brands/`. */
  logo: string;
  /** Intrinsic size of the logo file (viewBox or pixels): reserves the box and gives the aspect ratio. */
  logoWidth: number;
  logoHeight: number;
  /** Visual balance: multiplies the logo height (compact square marks get < 1). */
  logoScale?: number;
}

/**
 * The logo files were taken from Wikimedia Commons (they are the brands' trademarks). TODO(client): confirm that Rodalaser is authorised
 * to use each one, or replace them with the official files from each manufacturer's brand portal (same filenames in
 * `apps/web/public/images/brands/`). They are drawn in one flat white colour, so only the shape of the mark matters.
 * INA uses ina-mono.svg: the original ina.svg has white letters on a green diamond, which the one-colour filter turns into a blob,
 * so the mono version cuts the letters out of the diamond (even-odd fill).
 */
export const BRAND_LOGOS: Record<string, BrandLogo> = {
  skf: { logo: '/images/brands/skf.svg', logoWidth: 275, logoHeight: 66 },
  nsk: { logo: '/images/brands/nsk.svg', logoWidth: 552, logoHeight: 220 },
  fag: { logo: '/images/brands/fag.svg', logoWidth: 1024, logoHeight: 343 },
  ina: { logo: '/images/brands/ina-mono.svg', logoWidth: 768, logoHeight: 768 },
  ntn: { logo: '/images/brands/ntn.svg', logoWidth: 300, logoHeight: 108 },
  fersa: { logo: '/images/brands/fersa.png', logoWidth: 800, logoHeight: 240 },
  gates: { logo: '/images/brands/gates.svg', logoWidth: 421, logoHeight: 238, logoScale: 0.9 },
};
