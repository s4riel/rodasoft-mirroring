import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { PageHeaderComponent, TabComponent, TabsComponent } from '@rodasoft/ui';
import { BannersSection } from './banners.section';
import { BranchesWebSection } from './branches.section';
import { MessagesSection } from './messages.section';
import { NewsSection } from './news.section';

/** HU-TIE-04 · Content of the website: banners, news, branches as the web shows them and the contact messages. */
@Component({
  selector: 'rs-store-content-page',
  imports: [
    BannersSection,
    BranchesWebSection,
    MessagesSection,
    NewsSection,
    PageHeaderComponent,
    TabComponent,
    TabsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './store-content.page.html',
  styleUrl: './content.scss',
})
export class StoreContentPage {
  protected readonly breadcrumbs = [
    { label: 'Inicio', link: '/' },
    { label: 'Tienda en línea', link: '/store' },
    { label: 'Contenido web' },
  ];
  protected readonly tab = signal<string | undefined>('banners');
}
