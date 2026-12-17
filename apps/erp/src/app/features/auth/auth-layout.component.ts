import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TenantService } from '../../core/tenant.service';

/** Frame for the access screens (BC-01 to BC-04): brand panel + form. */
@Component({
  selector: 'rs-auth-layout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './auth-layout.component.html',
  styleUrl: './auth-layout.component.scss',
})
export class AuthLayoutComponent {
  protected readonly tenant = inject(TenantService);
  protected readonly year = new Date().getFullYear();
}
