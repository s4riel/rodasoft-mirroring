import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { InvitationLookup } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, NoteComponent } from '@rodasoft/ui';
import { firstValueFrom } from 'rxjs';
import { problemOf } from '../../core/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { SettingsApi } from '../settings/settings-api.service';
import { AuthLayoutComponent } from './auth-layout.component';

/** HU-CFG-02 · Public page of the invitation e-mail: the person accepts it, creating a password if they have none, or continues with Google. */
@Component({
  selector: 'rs-accept-invitation-page',
  imports: [ReactiveFormsModule, RouterLink, AuthLayoutComponent, ButtonComponent, FieldComponent, InputDirective, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <rs-auth-layout>
      <div class="head"><h1>Acepta tu invitación</h1></div>
      @if (done()) {
        <rs-note type="success" title="Listo">Tu cuenta quedó activa. Ya puedes iniciar sesión.</rs-note>
        <a rsButton size="lg" fill routerLink="/login">Iniciar sesión</a>
      } @else if (lookupError()) {
        <rs-note type="danger" title="No pudimos abrir la invitación">{{ lookupError() }}</rs-note>
        <a rsButton size="lg" fill variant="secondary" routerLink="/login">Ir a iniciar sesión</a>
      } @else if (invitation(); as who) {
        <p class="intro">
          Hola <strong>{{ who.name }}</strong>: te invitaron a <strong>{{ who.companyName }}</strong> con el correo <strong>{{ who.email }}</strong>.
        </p>
        @if (error()) {
          <rs-note type="danger" data-testid="invitation-error">{{ error() }}</rs-note>
        }
        <form [formGroup]="form" (ngSubmit)="submit()" novalidate>
          @if (who.needsPassword) {
            <rs-field label="Crea una contraseña" forId="password" hint="Mínimo 10 caracteres, con letras y números" [error]="fieldError()">
              <input rsInput [invalid]="!!fieldError()" id="password" type="password" autocomplete="new-password" formControlName="password" />
            </rs-field>
          }
          <button rsButton type="submit" size="lg" fill [loading]="loading()" data-testid="invitation-accept">Aceptar invitación</button>
        </form>
        <a rsButton variant="secondary" size="lg" fill [href]="googleUrl">Continuar con Google</a>
      } @else {
        <p class="intro" role="status">Abriendo tu invitación…</p>
      }
    </rs-auth-layout>
  `,
  styles: `
    .head { margin-bottom: var(--space-6); }
    .intro { margin: 0 0 var(--space-4); }
    form, :host rs-note { display: grid; gap: var(--space-5); margin-bottom: var(--space-4); }
  `,
})
export class AcceptInvitationPage implements OnInit {
  readonly token = input<string>('');
  private readonly api = inject(SettingsApi);
  private readonly auth = inject(AuthService);
  protected readonly googleUrl = this.auth.googleLoginUrl();

  protected readonly form = inject(NonNullableFormBuilder).group({
    password: ['', [Validators.minLength(10), Validators.pattern(/(?=.*[A-Za-z])(?=.*\d)/)]],
  });
  protected readonly invitation = signal<InvitationLookup | null>(null);
  protected readonly lookupError = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly done = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly fieldError = computed(() => (this.form.controls.password.touched && this.form.controls.password.invalid ? 'Mínimo 10 caracteres, con letras y números.' : ''));
  protected readonly needsPassword = computed(() => this.invitation()?.needsPassword ?? false);

  ngOnInit() {
    void this.lookup();
  }

  private async lookup() {
    const token = this.token();
    if (!token) {
      this.lookupError.set('El enlace de la invitación está incompleto. Pide una nueva al administrador.');
      return;
    }
    try {
      this.invitation.set(await firstValueFrom(this.api.invitation(token)));
    } catch (e) {
      this.lookupError.set(problemOf(e).message);
    }
  }

  async submit() {
    if (this.needsPassword() && (this.form.invalid || !this.form.controls.password.value)) {
      this.form.markAllAsTouched();
      this.error.set('La contraseña debe tener al menos 10 caracteres, con letras y números.');
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const password = this.form.controls.password.value;
      await firstValueFrom(this.api.acceptInvitation({ token: this.token(), ...(this.needsPassword() ? { password } : {}) }));
      this.done.set(true);
    } catch (e) {
      this.error.set(problemOf(e).message);
    } finally {
      this.loading.set(false);
    }
  }
}
