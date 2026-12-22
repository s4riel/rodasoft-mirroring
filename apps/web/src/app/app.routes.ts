import { Route } from '@angular/router';
import { DEFAULT_DESCRIPTION } from './core/seo.routes';

const section = (path: string, title: string, delivery: string, description: string): Route => ({
  path,
  title: `${title} · Rodalaser`,
  data: { title, delivery, seo: { description } },
  loadComponent: () => import('./pages/section/section.page').then((m) => m.SectionPage),
});

/** Site information architecture: 6-item header + cart (design-system, Site/Header). */
export const routes: Route[] = [
  {
    path: '',
    title: 'Rodamientos y repuestos con stock en Bolivia · Rodalaser',
    data: { seo: { description: DEFAULT_DESCRIPTION } },
    loadComponent: () => import('./pages/home/home.page').then((m) => m.HomePage),
  },
  {
    path: 'productos',
    title: 'Catálogo de rodamientos y repuestos · Rodalaser',
    data: { seo: { description: 'Catálogo de rodamientos y repuestos por marca, sector y medida, con precio y stock.' } },
    loadComponent: () => import('./pages/catalog/catalog.page').then((m) => m.CatalogPage),
  },
  {
    path: 'productos/:categoria',
    title: 'Productos · Rodalaser',
    data: { seo: { description: 'Productos de la categoría con precio y stock en Bolivia.' } },
    loadComponent: () => import('./pages/catalog/catalog.page').then((m) => m.CatalogPage),
  },
  section('marcas', 'Marcas', 'S3', 'Las marcas de rodamientos que importa y distribuye Rodalaser en Bolivia.'),
  section('sectores', 'Sectores', 'S3', 'Rodamientos para minería, agro, industria y transporte pesado.'),
  section('nosotros', 'Nosotros', 'S3: video de fondo y contenido al hacer scroll', 'Quiénes somos: importadores y distribuidores de rodamientos en Bolivia.'),
  section('novedades', 'Novedades', 'S3', 'Novedades, lanzamientos y noticias de Rodalaser.'),
  section('sectores/:slug', 'Sector', 'S3: repuestos del sector', 'Repuestos y rodamientos por sector: minería, automotriz, industria y agro.'),
  section('buscar', 'Búsqueda', 'S2: búsqueda inteligente por código, medida o vehículo', 'Busca rodamientos y repuestos por código, medida o vehículo.'),
  section('ofertas', 'Ofertas', 'S3', 'Ofertas y promociones en rodamientos y repuestos.'),
  section('contacto', 'Contacto', 'S3: mapa de Bolivia con las sucursales', 'Contacta a Rodalaser: sucursales, teléfonos y WhatsApp.'),
  section('carrito', 'Carrito', 'S3: carrito y checkout con QR, tarjeta y transferencia', 'Tu carrito de compras en Rodalaser.'),
  { path: '**', redirectTo: '' },
];
