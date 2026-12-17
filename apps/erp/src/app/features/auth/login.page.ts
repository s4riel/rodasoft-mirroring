import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { ButtonComponent, FieldComponent, IconButtonComponent, IconComponent, InputDirective, NoteComponent } from '@rodasoft/ui';
import { messageFor, problemOf } from '../../core/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { AuthLayoutComponent } from './auth-layout.component';

/** BC-01 (sign-in), BC-03 (Google), HU-BC-14: Google is the way in; e-mail + password is a secondary door for administrators. */
@Component({
  selector: 'rs-login-page',
  imports: [ReactiveFormsModule, AuthLayoutComponent, ButtonComponent, FieldComponent, IconButtonComponent, IconComponent, InputDirective, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './login.page.html',
  styleUrl: './login.page.scss',
})
export class LoginPage {
  /** query params (withComponentInputBinding) */
  readonly error = input<string>();
  readonly returnUrl = input<string>();

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly form = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });
  protected readonly loading = signal(false);
  protected readonly showPassword = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly submitted = signal(false);
  protected readonly googleUrl = this.auth.googleLoginUrl();

  protected readonly errorMessage = computed(() => this.submitError() ?? messageFor(this.error()));

  protected fieldError(name: 'email' | 'password'): string | null {
    const c = this.form.controls[name];
    if (!(c.touched || this.submitted()) || c.valid) return null;
    if (c.hasError('required')) return name === 'email' ? 'Ingresa tu correo' : 'Ingresa tu contraseña';
    if (c.hasError('email')) return 'Correo inválido';
    return null;
  }

  async submit() {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid || this.loading()) return;
    this.loading.set(true);
    this.submitError.set(null);
    try {
      const { email, password } = this.form.getRawValue();
      await this.auth.login(email, password);
      await this.router.navigateByUrl(this.returnUrl() || '/');
    } catch (e) {
      this.submitError.set(problemOf(e).message);
    } finally {
      this.loading.set(false);
    }
  }
}
