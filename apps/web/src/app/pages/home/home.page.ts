import { rxResource } from '@angular/core/rxjs-interop';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  BearingGuideComponent,
  WorkshopSceneComponent,
  ButtonComponent,
  FeatureItemComponent,
  GlassPanelComponent,
  IconComponent,
  LogoMarqueeComponent,
  type MarqueeBrand,
  ProposalCardComponent,
  RevealComponent,
} from '@rodasoft/ui';
import { catchError, forkJoin, of } from 'rxjs';
import { BrandService } from '../../core/brand.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { ShellSceneService } from '../../core/shell-scene.service';
import { injectUnknownPartWhatsapp } from '../../core/store-whatsapp';
import { StoreApiClient } from '../../data-access/store-api.client';
import { SiteSearchComponent } from '../../layout/site-search.component';
import { Bearing3dComponent } from '../../shared/bearing-3d/bearing-3d.component';
import { BearingHeroComponent } from '../../shared/bearing-3d/bearing-hero.component';
import { loadFeatured } from './featured';
import { InfoPanelComponent, SpecPanelComponent } from './hero-panels.component';
import { BRAND_LOGOS, HOME_HEADLINE, HOME_SECTOR_CARDS, HOME_WHATSAPP, HOME_WHY_ITEMS } from './home.sample-data';

/**
 * Home: a dark liquid-glass workshop scene (headline, search, 3D bearing, data panels, sector cards, "why Rodalaser" band and brands strip) followed by the white / gray / black section rhythm.
 * The featured bearing of the hero panels, the sector counts, the brands strip and the family count come from the store API (and the
 * page still renders without them when the API is down).
 */
@Component({
  selector: 'rs-home-page',
  imports: [
    GlassPanelComponent,
    IconComponent,
    ButtonComponent,
    RouterLink,
    FeatureItemComponent,
    LogoMarqueeComponent,
    SiteSearchComponent,
    ProposalCardComponent,
    BearingHeroComponent,
    Bearing3dComponent,
    SpecPanelComponent,
    InfoPanelComponent,
    BearingGuideComponent,
    WorkshopSceneComponent,
    RevealComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export class HomePage {
  protected readonly headline = HOME_HEADLINE;
  protected readonly why = HOME_WHY_ITEMS;
  private readonly api = inject(StoreApiClient);
  protected readonly guideWhatsapp = injectUnknownPartWhatsapp();

  /** null while loading, when there is none and when the API fails: the panels then offer the catalog. */
  private readonly featuredResource = rxResource({ stream: () => loadFeatured(this.api) });
  protected readonly featured = computed(() => (this.featuredResource.hasValue() ? this.featuredResource.value() : null));

  /** Catalog facts of the store; an API failure leaves them empty and the page falls back to its static text. */
  private readonly facts = rxResource({
    stream: () =>
      forkJoin({ brands: this.api.brands(), sectors: this.api.sectors(), categories: this.api.categories() }).pipe(
        catchError(() => of({ brands: [], sectors: [], categories: [] })),
      ),
  });

  /** Brands with published products, with their logo file when we have one. */
  protected readonly brands = computed<MarqueeBrand[]>(() => {
    const brands = this.facts.value()?.brands ?? [];
    return brands.length
      ? brands.map((b) => ({ name: b.name, slug: b.slug, ...BRAND_LOGOS[b.slug] }))
      : Object.entries(BRAND_LOGOS).map(([slug, logo]) => ({ name: slug.toUpperCase(), slug, ...logo }));
  });
  /** Number of product families (root categories with published products); null until known. */
  protected readonly familyCount = computed(() => {
    const roots = (this.facts.value()?.categories ?? []).filter((c) => !c.parentId).length;
    return roots || null;
  });
  protected readonly whatsappUrl = `https://wa.me/${HOME_WHATSAPP.phone}?text=${encodeURIComponent(HOME_WHATSAPP.message)}`;
  /** The sector cards with the number of published products of their sectors (summed: a product tagged with two of them counts twice). */
  protected readonly cards = computed(() => {
    const sectors = this.facts.value()?.sectors ?? [];
    return HOME_SECTOR_CARDS.map((card) => {
      const count = sectors.filter((s) => card.sectorSlugs.includes(s.slug)).reduce((sum, s) => sum + s.productCount, 0);
      const known = sectors.length > 0;
      return {
        ...card,
        query: { sector: card.sectorSlugs.join(',') },
        ctaLabel: known ? `Ver ${count.toLocaleString('es-BO')} productos` : 'Ver productos',
        ctaAriaLabel: `Ver repuestos de ${card.title.toLowerCase()}${known ? `, ${count.toLocaleString('es-BO')} productos` : ''}`,
      };
    });
  });

  constructor() {
    const seo = inject(SeoService);
    const siteUrl = inject(SITE_URL);
    seo.setJsonLd('organization', { '@context': 'https://schema.org', '@type': 'Organization', name: inject(BrandService).brand.name, url: siteUrl });

    // the header becomes transparent glass over the hero scene while this page is shown
    const scene = inject(ShellSceneService);
    scene.active.set(true);

    inject(DestroyRef).onDestroy(() => {
      seo.clearJsonLd('organization');
      scene.active.set(false);
    });
  }
}
