import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { PublicBranch } from '@rodasoft/domain';
import { ButtonComponent, GlassPanelComponent, IconComponent, RevealComponent } from '@rodasoft/ui';
import { BrandService } from '../../core/brand.service';
import {
  ABOUT_MISSION,
  ABOUT_VIDEO,
  ABOUT_VISION,
  CERTIFICATIONS,
  IMPORT_STEPS,
  TEAM,
} from '../../core/site-placeholders';
import { SiteContentApi } from '../../data-access/site-content.api';
import { ContentBannersComponent } from '../../layout/content-banners.component';

/** HU-WEB-13 · About us: the story told on scroll, over an optional background video. */
@Component({
  selector: 'rs-about-page',
  imports: [
    ButtonComponent,
    ContentBannersComponent,
    GlassPanelComponent,
    IconComponent,
    RevealComponent,
    RouterLink,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './about.page.html',
  styleUrls: ['../content-page.scss', './about.page.scss'],
})
export class AboutPage {
  protected readonly brand = inject(BrandService).brand.name;
  protected readonly video = ABOUT_VIDEO;
  protected readonly mission = ABOUT_MISSION;
  protected readonly vision = ABOUT_VISION;
  protected readonly steps = IMPORT_STEPS;
  protected readonly team = TEAM;
  protected readonly certifications = CERTIFICATIONS;

  private readonly api = inject(SiteContentApi);
  private readonly branches = rxResource({ stream: () => this.api.branches() });
  protected readonly list = computed<PublicBranch[]>(() =>
    this.branches.hasValue() ? this.branches.value() : [],
  );

  private readonly player = viewChild<ElementRef<HTMLVideoElement>>('player');

  constructor() {
    // the video only moves for visitors who did not ask for less motion; otherwise its first frame stays as a picture
    afterNextRender(() => {
      const video = this.player()?.nativeElement;
      if (!video || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      video.muted = true;
      void video.play().catch(() => undefined);
    });
  }
}
