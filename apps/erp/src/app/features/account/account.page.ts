import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { isStrongPassword, PASSWORD_MIN, type AccountProfile, type AccountSession } from '@rodasoft/domain';
import {
  AvatarComponent,
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import { firstValueFrom } from 'rxjs';
import { problemOf } from '../../core/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { formatInstant } from '../settings/settings-format';
import { AccountApi } from './account-api.service';

const SESSION_COLUMNS: DocTableColumn[] = [
  { key: 'device', label: 'Dispositivo', type: 'custom', primary: true },
  { key: 'ip', label: 'Dirección IP', hideBelow: 'md' },
  { key: 'startedAt', label: 'Inicio', hideBelow: 'lg' },
  { key: 'lastActivityAt', label: 'Última actividad', hideBelow: 'md' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

/** HU-BC-11, 12 · "Mi cuenta": profile and the active sessions of the signed-in person. */
@Component({
  selector: 'rs-account-page',
  imports: [
    ReactiveFormsModule,
    AvatarComponent,
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './account.page.html',
  styleUrl: './account.page.scss',
})
export class AccountPage implements OnInit {
  private readonly api = inject(AccountApi);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(NonNullableFormBuilder);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Mi cuenta' }];
  protected readonly sessionColumns = SESSION_COLUMNS;

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly profile = signal<AccountProfile | null>(null);
  protected readonly sessions = signal<readonly AccountSession[]>([]);
  protected readonly initials = computed(() =>
    (this.profile()?.name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join(''),
  );
  protected readonly lastLogin = computed(() => {
    const at = this.profile()?.lastLoginAt;
    return at ? formatInstant(at) : '—';
  });
  protected readonly branchesText = computed(() => {
    const profile = this.profile();
    if (!profile) return '';
    return profile.allBranches ? 'Todas las sucursales' : profile.branches.map((b) => b.name).join(', ') || '—';
  });

  protected readonly nameForm = this.fb.group({ name: ['', [Validators.required, Validators.maxLength(120)]] });
  protected readonly savingName = signal(false);
  protected readonly nameError = signal<string | null>(null);

  protected readonly passwordForm = this.fb.group({
    currentPassword: ['', [Validators.required]],
    newPassword: ['', [Validators.required, (c: AbstractControl) => (c.value && !isStrongPassword(c.value) ? { weak: true } : null)]],
    repeat: ['', [Validators.required]],
  });
  protected readonly passwordMin = PASSWORD_MIN;
  protected readonly savingPassword = signal(false);
  protected readonly passwordError = signal<string | null>(null);
  protected readonly passwordSubmitted = signal(false);

  protected readonly confirmOthersOpen = signal(false);
  protected readonly closingOthers = signal(false);
  protected readonly sessionError = signal<string | null>(null);

  protected readonly sessionRows = computed<DocTableRow[]>(() =>
    this.sessions().map((s) => ({
      id: s.id,
      label: s.device ?? 'Dispositivo desconocido',
      cells: { device: s.device ?? 'Dispositivo desconocido', ip: s.ip ?? '—', startedAt: formatInstant(s.startedAt), lastActivityAt: formatInstant(s.lastActivityAt) },
    })),
  );
  protected readonly hasOthers = computed(() => this.sessions().some((s) => !s.current));

  ngOnInit() {
    void this.load();
  }

  protected async load() {
    this.state.set('loading');
    try {
      const [profile, sessions] = await Promise.all([firstValueFrom(this.api.profile()), firstValueFrom(this.api.sessions())]);
      this.profile.set(profile);
      this.sessions.set(sessions);
      this.nameForm.controls.name.setValue(profile.name);
      this.state.set('ready');
    } catch (e) {
      this.errorMessage.set(problemOf(e).message);
      this.state.set('error');
    }
  }

  protected isCurrent(id: string): boolean {
    return this.sessions().find((s) => s.id === id)?.current ?? false;
  }

  protected async saveName() {
    this.nameForm.markAllAsTouched();
    if (this.nameForm.invalid || this.savingName()) return;
    this.savingName.set(true);
    this.nameError.set(null);
    try {
      const profile = await firstValueFrom(this.api.updateName({ name: this.nameForm.controls.name.value.trim() }));
      this.profile.set(profile);
      this.auth.user.update((u) => (u ? { ...u, name: profile.name } : u));
      this.toast.success('Tu nombre se actualizó.');
    } catch (e) {
      this.nameError.set(problemOf(e).message);
    } finally {
      this.savingName.set(false);
    }
  }

  protected passwordFieldError(name: 'currentPassword' | 'newPassword' | 'repeat'): string | null {
    if (!this.passwordSubmitted()) return null;
    const c = this.passwordForm.controls[name];
    if (c.hasError('required')) return name === 'currentPassword' ? 'Ingresa tu contraseña actual.' : name === 'newPassword' ? 'Ingresa la nueva contraseña.' : 'Repite la nueva contraseña.';
    if (name === 'newPassword' && c.hasError('weak')) return `Usa al menos ${PASSWORD_MIN} caracteres, con letras y números.`;
    if (name === 'repeat' && c.value !== this.passwordForm.controls.newPassword.value) return 'Las contraseñas no coinciden.';
    return null;
  }

  protected async savePassword() {
    this.passwordSubmitted.set(true);
    this.passwordForm.markAllAsTouched();
    if (this.savingPassword()) return;
    if (this.passwordFieldError('currentPassword') || this.passwordFieldError('newPassword') || this.passwordFieldError('repeat')) return;
    this.savingPassword.set(true);
    this.passwordError.set(null);
    try {
      const { currentPassword, newPassword } = this.passwordForm.getRawValue();
      await firstValueFrom(this.api.changePassword({ currentPassword, newPassword }));
      this.passwordForm.reset();
      this.passwordSubmitted.set(false);
      this.toast.success('Tu contraseña se actualizó. Cerramos tus otras sesiones.');
      this.sessions.set(await firstValueFrom(this.api.sessions()));
    } catch (e) {
      this.passwordError.set(problemOf(e).message);
    } finally {
      this.savingPassword.set(false);
    }
  }

  protected async closeSession(id: string) {
    this.sessionError.set(null);
    try {
      await firstValueFrom(this.api.revokeSession(id));
      this.toast.success('Sesión cerrada.');
      this.sessions.set(await firstValueFrom(this.api.sessions()));
    } catch (e) {
      this.sessionError.set(problemOf(e).message);
    }
  }

  protected async closeOthers() {
    this.closingOthers.set(true);
    this.sessionError.set(null);
    try {
      await firstValueFrom(this.api.revokeOtherSessions());
      this.confirmOthersOpen.set(false);
      this.toast.success('Cerramos las demás sesiones.');
      this.sessions.set(await firstValueFrom(this.api.sessions()));
    } catch (e) {
      this.confirmOthersOpen.set(false);
      this.sessionError.set(problemOf(e).message);
    } finally {
      this.closingOthers.set(false);
    }
  }
}
