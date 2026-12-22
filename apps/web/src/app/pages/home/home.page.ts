import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ButtonComponent, FeatureItemComponent, GlassPanelComponent, IconComponent, LogoMarqueeComponent, ProposalCardComponent, SearchBarComponent } from '@rodasoft/ui';
import { BrandService } from '../../core/brand.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { ShellSceneService } from '../../core/shell-scene.service';
import { Bearing3dComponent } from './bearing-3d.component';
import { BearingHeroComponent } from './bearing-hero.component';
import { InfoPanelComponent, SpecPanelComponent } from './hero-panels.component';
import { HOME_BRANDS, HOME_FAMILY_COUNT, HOME_HEADLINE, HOME_SECTOR_CARDS, HOME_WHATSAPP, HOME_WHY_ITEMS } from './home.sample-data';

/**
 * Home: a dark liquid-glass workshop scene (headline, search, 3D bearing, data panels, sector cards, "why Rodalaser" band and brands strip) followed by the white / gray / black section rhythm.
 * The hero content is sample data until S1 (see `home.sample-data.ts`).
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
    SearchBarComponent,
    ProposalCardComponent,
    BearingHeroComponent,
    Bearing3dComponent,
    SpecPanelComponent,
    InfoPanelComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
})
export class HomePage {
  private readonly router = inject(Router);

  protected readonly query = signal('');
  protected readonly headline = HOME_HEADLINE;
  protected readonly why = HOME_WHY_ITEMS;
  protected readonly brands = HOME_BRANDS;
  protected readonly familyCount = HOME_FAMILY_COUNT;
  protected readonly whatsappUrl = `https://wa.me/${HOME_WHATSAPP.phone}?text=${encodeURIComponent(HOME_WHATSAPP.message)}`;
  protected readonly cards = HOME_SECTOR_CARDS;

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

  protected search(q: string): void {
    void this.router.navigate(['/buscar'], { queryParams: { q } });
  }
}
