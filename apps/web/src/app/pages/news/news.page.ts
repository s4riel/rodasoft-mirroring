import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { PublicNewsSummary } from '@rodasoft/domain';
import {
  ButtonComponent,
  GlassPanelComponent,
  SkeletonComponent,
  StoreStateComponent,
} from '@rodasoft/ui';
import { SiteContentApi, siteImageUrl } from '../../data-access/site-content.api';
import { ContentBannersComponent } from '../../layout/content-banners.component';
import { newsDate } from './news-date';

/** HU-WEB-16 · News list. */
@Component({
  selector: 'rs-news-page',
  imports: [
    ButtonComponent,
    ContentBannersComponent,
    GlassPanelComponent,
    RouterLink,
    SkeletonComponent,
    StoreStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './news.page.html',
  styleUrls: ['../content-page.scss', './news.page.scss'],
})
export class NewsPage {
  private readonly api = inject(SiteContentApi);
  protected readonly posts = rxResource({ stream: () => this.api.news() });
  protected readonly list = computed<PublicNewsSummary[]>(() =>
    this.posts.hasValue() ? this.posts.value() : [],
  );
  protected readonly date = newsDate;
  protected readonly imageUrl = siteImageUrl;
}
