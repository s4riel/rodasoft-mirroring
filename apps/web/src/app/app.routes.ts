import { Route } from '@angular/router';
import { DEFAULT_DESCRIPTION } from './core/seo.routes';

const section = (path: string, title: string, delivery: string, description: string): Route => ({
  path,
  title: `${title} · Rodalaser`,
  data: { title, delivery, seo: { description } },
  loadComponent: () => import('./pages/section/section.page').then((m) => m.SectionPage),
});

const page = (path: string, title: string, description: string, loadComponent: NonNullable<Route['loadComponent']>): Route => ({
  path,
  title: `${title} · Rodalaser`,
  data: { seo: { description } },
  loadComponent,
});

/** Site information architecture: 6-item header + cart (design-system, Site/Header). */
export const routes: Route[] = [
  {
    path: '',
    title: 'Rodamientos y repuestos con stock en Bolivia · Rodalaser',
    data: { seo: { description: DEFAULT_DESCRIPTION } },
    loadComponent: () => import('./pages/home/home.page').then((m) => m.HomePage),
  },
  section('productos', 'Productos', 'S3: catálogo con filtros por marca, sector y medida', 'Catálogo de rodamientos y repuestos por marca, sector y medida, con precio y stock por sucursal.'),
  section('marcas', 'Marcas', 'S3', 'Las marcas de rodamientos que importa y distribuye Rodalaser en Bolivia.'),
  section('sectores', 'Sectores', 'S3', 'Rodamientos para minería, agro, industria y transporte pesado.'),
  page('nosotros', 'Nosotros', 'Quiénes somos: importadores y distribuidores de rodamientos en Bolivia.', () => import('./pages/about/about.page').then((m) => m.AboutPage)),
  page('novedades', 'Novedades', 'Novedades, lanzamientos y noticias de Rodalaser.', () => import('./pages/news/news.page').then((m) => m.NewsPage)),
  page('novedades/:slug', 'Novedades', 'Noticias y artículos de Rodalaser.', () => import('./pages/news/news-article.page').then((m) => m.NewsArticlePage)),
  page('politicas', 'Políticas', 'Políticas de compras, envíos y privacidad de Rodalaser.', () => import('./pages/policies/policies.page').then((m) => m.PoliciesPage)),
  section('sectores/:slug', 'Sector', 'S3: repuestos del sector', 'Repuestos y rodamientos por sector: minería, automotriz, industria y agro.'),
  section('buscar', 'Búsqueda', 'S2: búsqueda inteligente por código, medida o vehículo', 'Busca rodamientos y repuestos por código, medida o vehículo.'),
  section('ofertas', 'Ofertas', 'S3', 'Ofertas y promociones en rodamientos y repuestos.'),
  page('contacto', 'Contacto y sucursales', 'Contacta a Rodalaser por WhatsApp o formulario y visita nuestras sucursales en Cochabamba.', () => import('./pages/contact/contact.page').then((m) => m.ContactPage)),
  section('carrito', 'Carrito', 'S3: carrito y checkout con QR, tarjeta y transferencia', 'Tu carrito de compras en Rodalaser.'),
  { path: '**', redirectTo: '' },
];
