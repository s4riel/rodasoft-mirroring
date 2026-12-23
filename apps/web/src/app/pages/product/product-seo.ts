import type { StoreProductPage } from '@rodasoft/domain';
import type { SeoData } from '../../core/seo.service';
import { formatPrice, measuresLabel } from '../catalog/catalog-query';

export const productPath = (slug: string): string => `/p/${slug}`;

const DESCRIPTION_LIMIT = 160;

/** Title and description of the product (its SEO fields, else built from its data), canonical and Open Graph image. */
export function productSeo(product: StoreProductPage, image: string | null): SeoData {
  const measures = measuresLabel(product.dimensions);
  const fallback = [
    `${product.name} (${product.code}) de ${product.brand.name}.`,
    measures ? `Medidas ${measures}.` : '',
    `${formatPrice(product.price)}, ${product.stock.level === 'out' ? 'consulta disponibilidad' : 'con stock'} en Cochabamba.`,
  ]
    .filter(Boolean)
    .join(' ');
  return {
    title: product.seoTitle?.trim() || `${titleName(product)} · ${product.brand.name} · Rodalaser`,
    description: (product.seoDescription?.trim() || fallback).slice(0, DESCRIPTION_LIMIT),
    path: productPath(product.slug),
    type: 'product',
    ...(image ? { image } : {}),
  };
}

/** The manufacturer code makes the title unique; it is not repeated when the name already carries it. */
function titleName(product: StoreProductPage): string {
  return product.name.toLowerCase().includes(product.code.toLowerCase()) ? product.name : `${product.name} ${product.code}`;
}

export function productJsonLd(product: StoreProductPage, siteUrl: string, images: readonly string[]) {
  const url = siteUrl + productPath(product.slug);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    sku: product.sku,
    mpn: product.code,
    brand: { '@type': 'Brand', name: product.brand.name },
    category: product.category.name,
    ...(product.seoDescription ? { description: product.seoDescription } : {}),
    ...(images.length ? { image: images } : {}),
    url,
    offers: {
      '@type': 'Offer',
      url,
      price: product.price,
      priceCurrency: 'BOB',
      availability: `https://schema.org/${product.stock.level === 'out' ? 'OutOfStock' : 'InStock'}`,
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: 'Rodalaser' },
    },
  };
}

/** Inicio / Productos / category chain / product, as the breadcrumb shows it. */
export function productTrail(product: StoreProductPage): { label: string; link?: string }[] {
  return [
    { label: 'Inicio', link: '/' },
    { label: 'Productos', link: '/productos' },
    ...product.categoryPath.map((c) => ({ label: c.name, link: `/productos/${c.slug}` })),
    { label: product.name },
  ];
}

export function breadcrumbJsonLd(product: StoreProductPage, siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: productTrail(product).map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.label,
      item: siteUrl + (item.link ?? productPath(product.slug)),
    })),
  };
}
