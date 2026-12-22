import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  RESPONSE_INIT,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { DomSanitizer } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { parseContent, youtubeId, type PublicNewsPost } from '@rodasoft/domain';
import {
  ButtonComponent,
  ContentBlocksComponent,
  GlassPanelComponent,
  IconComponent,
  SkeletonComponent,
  StoreStateComponent,
} from '@rodasoft/ui';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { SiteContentApi, siteImageUrl } from '../../data-access/site-content.api';
import { newsDate } from './news-date';

/** HU-WEB-16 · One article or video. */
@Component({
  selector: 'rs-news-article-page',
  imports: [
    ButtonComponent,
    ContentBlocksComponent,
    GlassPanelComponent,
    IconComponent,
    RouterLink,
    SkeletonComponent,
    StoreStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './news-article.page.html',
  styleUrls: ['../content-page.scss', './news-article.page.scss'],
})
export class NewsArticlePage {
  private readonly api = inject(SiteContentApi);
  private readonly sanitizer = inject(DomSanitizer);

  /** from the route */
  readonly slug = input.required<string>();

  protected readonly post = rxResource({
    params: () => this.slug(),
    stream: ({ params }) => this.api.post(params),
  });
  protected readonly article = computed<PublicNewsPost | null>(() =>
    this.post.hasValue() ? this.post.value() : null,
  );
  protected readonly missing = computed(() => {
    // `rxResource` wraps what is not an `Error` (the HTTP response) and keeps it as the cause
    const error = this.post.error() as { status?: number; cause?: { status?: number } } | undefined;
    return (error?.cause?.status ?? error?.status) === 404;
  });
  protected readonly blocks = computed(() => parseContent(this.article()?.body ?? ''));
  protected readonly videoId = computed(() => youtubeId(this.article()?.videoUrl ?? ''));
  /** the player loads only when the visitor asks for it, so no third party is contacted before */
  protected readonly playing = linkedSignal({ source: this.slug, computation: () => false });
  protected readonly embed = computed(() => {
    const id = this.videoId();
    // `id` is eleven characters of [A-Za-z0-9_-] (checked by youtubeId), so the address cannot be bent elsewhere
    return id
      ? this.sanitizer.bypassSecurityTrustResourceUrl(
          `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`,
        )
      : null;
  });
  protected readonly date = newsDate;
  protected readonly imageUrl = siteImageUrl;

  constructor() {
    const seo = inject(SeoService);
    const siteUrl = inject(SITE_URL);
    const response = inject(RESPONSE_INIT, { optional: true });
    effect(() => {
      const post = this.article();
      if (post) {
        seo.set({
          title: `${post.title} · Rodalaser`,
          description: post.summary,
          path: `/novedades/${post.slug}`,
          type: 'article',
          ...(post.imageFile ? { image: siteUrl + siteImageUrl(post.imageFile) } : {}),
        });
        seo.setJsonLd('article', {
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          headline: post.title,
          description: post.summary,
          datePublished: post.publishedAt,
          ...(post.imageFile ? { image: siteUrl + siteImageUrl(post.imageFile) } : {}),
        });
      } else if (this.missing() && response) {
        response.status = 404;
      }
    });
    inject(DestroyRef).onDestroy(() => seo.clearJsonLd('article'));
  }
}
