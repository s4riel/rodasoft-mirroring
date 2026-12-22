import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { ButtonComponent, GlassPanelComponent } from '@rodasoft/ui';
import { catchError, of } from 'rxjs';
import { SiteContentApi, siteImageUrl } from '../data-access/site-content.api';

/** The published banners of a page (ERP › Contenido web). With none, or if they cannot be loaded, nothing is shown. */
@Component({
  selector: 'rs-content-banner-list',
  imports: [ButtonComponent, GlassPanelComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-banners.component.html',
  styleUrl: './content-banners.component.scss',
})
export class ContentBannersComponent {
  private readonly api = inject(SiteContentApi);
  readonly placement = input.required<'NEWS' | 'ABOUT'>();
  protected readonly imageUrl = siteImageUrl;

  protected readonly banners = rxResource({
    params: () => this.placement(),
    stream: ({ params }) => this.api.banners(params).pipe(catchError(() => of([]))),
    defaultValue: [],
  });

  protected isExternal(url: string): boolean {
    return !url.startsWith('/');
  }
}
