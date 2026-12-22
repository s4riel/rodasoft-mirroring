import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
} from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { whatsappUrl, type PublicBranch } from '@rodasoft/domain';
import {
  BranchMapComponent,
  ButtonComponent,
  GlassPanelComponent,
  IconComponent,
  RevealComponent,
  SkeletonComponent,
  StoreStateComponent,
} from '@rodasoft/ui';
import { BrandService } from '../../core/brand.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { WHATSAPP } from '../../core/site-placeholders';
import { SiteContentApi } from '../../data-access/site-content.api';
import { branchJsonLd, directionsUrl } from './branch-seo';
import { ContactFormComponent } from './contact-form.component';

/** HU-WEB-14 and HU-WEB-15 · Contact and branches on one page: WhatsApp and the form first, then the map. */
@Component({
  selector: 'rs-contact-page',
  imports: [
    BranchMapComponent,
    ButtonComponent,
    ContactFormComponent,
    GlassPanelComponent,
    IconComponent,
    RevealComponent,
    RouterLink,
    SkeletonComponent,
    StoreStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './contact.page.html',
  styleUrls: ['../content-page.scss', './contact.page.scss'],
})
export class ContactPage {
  private readonly api = inject(SiteContentApi);

  protected readonly branches = rxResource({ stream: () => this.api.branches() });
  protected readonly list = computed<PublicBranch[]>(() =>
    this.branches.hasValue() ? this.branches.value() : [],
  );
  protected readonly selected = signal<string | null>(null);
  protected readonly directions = directionsUrl;
  /** the head office's number saved in the ERP, or the placeholder */
  protected readonly whatsapp = computed(() =>
    whatsappUrl(this.list().find((b) => b.whatsapp)?.whatsapp ?? WHATSAPP.phone, WHATSAPP.message),
  );

  constructor() {
    const seo = inject(SeoService);
    const siteUrl = inject(SITE_URL);
    const company = inject(BrandService).brand.name;
    let published: string[] = [];
    const clear = () => published.forEach((id) => seo.clearJsonLd(id));
    effect(() => {
      clear();
      published = this.list().map((branch) => {
        const id = `branch-${branch.code}`;
        seo.setJsonLd(id, branchJsonLd(branch, company, siteUrl));
        return id;
      });
    });
    inject(DestroyRef).onDestroy(clear);
  }

  protected branchWhatsapp(branch: PublicBranch): string | null {
    return branch.whatsapp ? whatsappUrl(branch.whatsapp, WHATSAPP.message) : null;
  }

  protected showOnMap(id: string): void {
    this.selected.set(id);
  }
}
