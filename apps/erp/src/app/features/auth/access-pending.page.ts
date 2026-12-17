import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, IconComponent } from '@rodasoft/ui';
import { messageFor } from '../../core/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { AuthLayoutComponent } from './auth-layout.component';

/** HU-BC-14 · Where a person lands after signing in with Google without access: waiting for approval, rejected, or refused. */
@Component({
  selector: 'rs-access-pending-page',
  imports: [RouterLink, AuthLayoutComponent, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './access-pending.page.html',
  styleUrl: './access-pending.page.scss',
})
export class AccessPendingPage {
  /** query param (withComponentInputBinding): ACCESS_PENDING (default), ACCESS_REJECTED, TOO_MANY_PENDING_REQUESTS, ACCOUNT_DISABLED */
  readonly error = input<string>();

  private readonly auth = inject(AuthService);
  protected readonly googleUrl = this.auth.googleLoginUrl();

  protected readonly rejected = computed(() => this.error() === 'ACCESS_REJECTED');
  protected readonly title = computed(() => (this.rejected() ? 'Solicitud rechazada' : this.error() === 'ACCESS_PENDING' || !this.error() ? 'Solicitud enviada' : 'No pudimos darte acceso'));
  protected readonly message = computed(() => messageFor(this.error() || 'ACCESS_PENDING') ?? messageFor('ACCESS_PENDING'));
}
