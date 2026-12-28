import { Route } from '@angular/router';
import { DEFAULT_DESCRIPTION } from './core/seo.routes';

const section = (path: string, title: string, description: string): Route => ({
  path,
  title: `${title} · Rodalaser`,
  data: { title, seo: { description } },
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
  page('p/:slug', 'Producto', 'Ficha del producto con precio y stock en Bolivia.', () => import('./pages/product/product.page').then((m) => m.ProductPage)),
  section('marcas', 'Marcas', 'Las marcas de rodamientos que importa y distribuye Rodalaser en Bolivia.'),
  section('sectores', 'Sectores', 'Rodamientos para minería, agro, industria y transporte pesado.'),
  page('nosotros', 'Nosotros', 'Quiénes somos: importadores y distribuidores de rodamientos en Bolivia.', () => import('./pages/about/about.page').then((m) => m.AboutPage)),
  page('novedades', 'Novedades', 'Novedades, lanzamientos y noticias de Rodalaser.', () => import('./pages/news/news.page').then((m) => m.NewsPage)),
  page('novedades/:slug', 'Novedades', 'Noticias y artículos de Rodalaser.', () => import('./pages/news/news-article.page').then((m) => m.NewsArticlePage)),
  page('politicas', 'Políticas', 'Políticas de compras, envíos y privacidad de Rodalaser.', () => import('./pages/policies/policies.page').then((m) => m.PoliciesPage)),
  section('sectores/:slug', 'Sector', 'Repuestos y rodamientos por sector: minería, automotriz, industria y agro.'),
  {
    path: 'buscar',
    title: 'Buscar · Rodalaser',
    data: { seo: { description: 'Busca rodamientos y repuestos por código, medida o marca, con precio y stock.', noindex: true } },
    loadComponent: () => import('./pages/search/search.page').then((m) => m.SearchPage),
  },
  section('ofertas', 'Ofertas', 'Ofertas y promociones en rodamientos y repuestos.'),
  page('contacto', 'Contacto y sucursales', 'Contacta a Rodalaser por WhatsApp o formulario y visita nuestras sucursales en Cochabamba.', () => import('./pages/contact/contact.page').then((m) => m.ContactPage)),
  {
    path: 'carrito',
    title: 'Carrito · Rodalaser',
    data: { seo: { description: 'Tu carrito de compras en Rodalaser.', noindex: true } },
    loadComponent: () => import('./pages/cart/cart.page').then((m) => m.CartPage),
  },
  {
    path: 'checkout',
    title: 'Finalizar compra · Rodalaser',
    data: { seo: { description: 'Completa tus datos y paga tu pedido en Rodalaser.', noindex: true } },
    loadComponent: () => import('./pages/checkout/checkout.page').then((m) => m.CheckoutPage),
  },
  {
    path: 'pedido/:code',
    title: 'Tu pedido · Rodalaser',
    data: { seo: { description: 'Estado de tu pedido en Rodalaser.', noindex: true } },
    loadComponent: () => import('./pages/order/order.page').then((m) => m.OrderPage),
  },
  { path: '**', redirectTo: '' },
];
