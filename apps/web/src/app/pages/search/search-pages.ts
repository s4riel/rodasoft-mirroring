import { searchWords } from '@rodasoft/domain';

export interface SitePageResult {
  title: string;
  link: string;
  /** words a buyer may search, without accents */
  keywords: string;
}

/** The pages of the site that are not products: they are part of the app, so they are matched here and not by the API. */
const SITE_PAGES: readonly SitePageResult[] = [
  { title: 'Políticas de compras, envíos y privacidad', link: '/politicas', keywords: 'politicas politica compras envios envio entrega privacidad garantia cambios devoluciones pagos' },
  { title: 'Contacto y sucursales', link: '/contacto', keywords: 'contacto sucursales sucursal ubicacion direccion telefono whatsapp horario horarios cochabamba mapa' },
  { title: 'Nosotros', link: '/nosotros', keywords: 'nosotros empresa rodalaser importadores mision vision' },
];

/** Pages with every word of the query among their keywords (words of 3 letters or more, numbers left out). */
export function matchingPages(query: string): SitePageResult[] {
  const words = searchWords(query).filter((word) => word.length >= 3 && !/^\d+$/.test(word));
  if (!words.length) return [];
  return SITE_PAGES.filter((page) => words.every((word) => page.keywords.split(' ').some((key) => key.startsWith(word))));
}
