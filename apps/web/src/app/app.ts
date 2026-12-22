import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToastOutletComponent } from '@rodasoft/ui';
import { BrandService } from './core/brand.service';
import { SiteFooterComponent } from './layout/site-footer.component';
import { SiteHeaderComponent } from './layout/site-header.component';

@Component({
  selector: 'rs-root',
  imports: [RouterOutlet, ToastOutletComponent, SiteHeaderComponent, SiteFooterComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rs-site-header [brand]="brand.brand.name" />
    <main id="main-content"><router-outlet /></main>
    <rs-site-footer [brand]="brand.brand.name" />
    <rs-toast-outlet />
  `,
})
export class App {
  protected readonly brand = inject(BrandService);
}
