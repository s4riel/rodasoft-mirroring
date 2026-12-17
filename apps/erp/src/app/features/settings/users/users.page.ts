import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RoleItem, SettingsUserItem, SettingsUserStatus } from '@rodasoft/domain';
import {
  AvatarComponent,
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  RowActionComponent,
  RowMenuItem,
  RS_PERMISSIONS,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  SwitchComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { ContextStore } from '../../../core/context.store';
import { SettingsApi } from '../settings-api.service';
import { formatInstant, settingsMessage } from '../settings-format';
import { PendingRequestsStore } from './pending-requests.store';

const COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Usuario' },
  { key: 'role', label: 'Rol' },
  { key: 'branches', label: 'Sucursales' },
  { key: 'lastLogin', label: 'Último ingreso' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const STATUS_OPTIONS: SelectOption[] = [
  { value: '', label: 'Todos los estados' },
  { value: 'ACTIVE', label: 'Activo' },
  { value: 'PENDING', label: 'Pendiente' },
  { value: 'REJECTED', label: 'Rechazado' },
  { value: 'INACTIVE', label: 'Inactivo' },
];

type Draft = { roleId: string; allBranches: boolean; branchIds: string[] };

/**
 * HU-CFG-02, HU-BC-14 · Users: people ask for access by signing in with Google; here an administrator enables them (role + branches)
 * or rejects them. Also the list with filters, role and branch changes, and deactivation.
 */
@Component({
  selector: 'rs-settings-users-page',
  imports: [
    AvatarComponent,
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './users.page.html',
  styleUrl: '../settings-list.scss',
})
export class UsersPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly permissions = inject(RS_PERMISSIONS);
  private readonly pendingStore = inject(PendingRequestsStore);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Usuarios' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly users = signal<readonly SettingsUserItem[]>([]);
  protected readonly roles = signal<readonly RoleItem[]>([]);
  /** People waiting for approval, whatever the filters say. */
  protected readonly pending = signal<readonly SettingsUserItem[]>([]);

  protected readonly search = signal('');
  protected readonly statusFilter = signal<unknown>('');
  protected readonly roleFilter = signal<unknown>('');

  protected readonly roleOptions = computed<SelectOption[]>(() => this.roles().map((role) => ({ value: role.id, label: role.name })));
  protected readonly roleFilterOptions = computed<SelectOption[]>(() => [{ value: '', label: 'Todos los roles' }, ...this.roleOptions()]);
  protected readonly branchOptions = computed(() => this.ctx.branches().map((branch) => ({ id: branch.id, name: branch.name })));

  /** The user whose role and branches the form sets: an approval (status PENDING) or an edit. */
  protected readonly editing = signal<SettingsUserItem | null>(null);
  protected readonly approving = computed(() => this.editing()?.status === 'PENDING');
  protected readonly formOpen = signal(false);
  protected readonly draft = signal<Draft>({ roleId: '', allBranches: true, branchIds: [] });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const errors: Partial<Record<'roleId' | 'branchIds', string>> = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!d.roleId) errors.roleId = 'Elige un rol.';
    if (!d.allBranches && d.branchIds.length === 0) errors.branchIds = 'Elige al menos una sucursal o marca todas.';
    return errors;
  });

  /** Without a status filter the pending ones show in their own block, not twice. */
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.users()
      .filter((user) => this.statusFilter() === 'PENDING' || user.status !== 'PENDING')
      .map((user) => ({
        id: user.membershipId,
        label: user.name,
        cells: {
          name: `${user.name} · ${user.email}`,
          role: user.roleName ?? '—',
          branches: user.allBranches ? 'Todas' : user.branches.map((branch) => branch.name).join(', ') || '—',
          lastLogin: user.status === 'PENDING' ? `Solicitó el ${formatInstant(user.requestedAt)}` : formatInstant(user.lastLoginAt),
          status: statusCell(user),
        },
      })),
  );

  constructor() {
    this.api.roles().subscribe({ next: (roles) => this.roles.set(roles), error: () => this.roles.set([]) });
    effect(() => {
      // every filter change asks the server again
      const filters = { q: this.search().trim(), status: this.statusFilter() as SettingsUserStatus | '', roleId: this.roleFilter() as string };
      untracked(() => this.reload(filters));
    });
    effect(() => {
      if (!this.formOpen()) untracked(() => this.editing.set(null));
    });
  }

  protected userOf(id: string): SettingsUserItem | undefined {
    return this.users().find((user) => user.membershipId === id);
  }

  /** The actions the person may receive, the destructive one last. */
  protected menuFor(user: SettingsUserItem): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    const item = (key: string, label: string, icon: RowMenuItem['icon'], danger = false): void => {
      items.push({ key, label, icon, danger, testId: `user-${key}-${user.email}` });
    };
    if (user.status === 'PENDING') item('approve', 'Habilitar', 'check');
    if (user.status === 'ACTIVE') item('edit', 'Editar', 'edit');
    if (user.status === 'ACTIVE' && user.lockedUntil) item('unlock', 'Desbloquear', 'user');
    if (user.status === 'ACTIVE' && !user.isSelf) item('sessions', 'Cerrar sesiones', 'logout');
    if (user.status === 'ACTIVE' && user.isAdmin && !user.isSelf && this.permissions().has('settings.roles.manage')) {
      item('password', 'Contraseña temporal', 'hash');
    }
    if (user.status === 'INACTIVE' && !user.isSelf) item('toggle', 'Reactivar', 'play');
    if (user.status === 'ACTIVE' && !user.isSelf) item('toggle', 'Desactivar', 'pause', true);
    if (user.status === 'PENDING') item('reject', 'Rechazar', 'close', true);
    if (user.status === 'REJECTED') item('remove', 'Quitar solicitud', 'trash', true);
    return items;
  }

  protected onAction(user: SettingsUserItem, key: string): void {
    switch (key) {
      case 'approve':
        this.openApprove(user);
        break;
      case 'edit':
        this.openEdit(user);
        break;
      case 'unlock':
        this.unlock(user);
        break;
      case 'sessions':
        this.askRevokeSessions(user);
        break;
      case 'password':
        this.askTemporaryPassword(user);
        break;
      case 'toggle':
        this.toggle(user);
        break;
      case 'reject':
        this.askReject(user);
        break;
      case 'remove':
        this.removeRequest(user);
        break;
    }
  }

  protected initials(name: string): string {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join('');
  }

  protected requestedOn(user: SettingsUserItem): string {
    return formatInstant(user.requestedAt);
  }

  protected reload(filters = { q: this.search().trim(), status: this.statusFilter() as SettingsUserStatus | '', roleId: this.roleFilter() as string }) {
    this.state.set('loading');
    this.api.users({ ...(filters.q ? { q: filters.q } : {}), ...(filters.status ? { status: filters.status } : {}), ...(filters.roleId ? { roleId: filters.roleId } : {}) }).subscribe({
      next: (users) => {
        this.users.set(users);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
    this.loadPending();
  }

  private loadPending() {
    this.pendingStore.refresh();
    this.api.users({ status: 'PENDING' }).subscribe({ next: (users) => this.pending.set(users), error: () => this.pending.set([]) });
  }

  protected set<K extends keyof Draft>(key: K, value: Draft[K]) {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected hasBranch(id: string): boolean {
    return this.draft().branchIds.includes(id);
  }

  protected toggleBranch(id: string, on: boolean) {
    this.draft.update((d) => ({ ...d, branchIds: on ? [...new Set([...d.branchIds, id])] : d.branchIds.filter((b) => b !== id) }));
  }

  /** "Habilitar": the same role and branches form, with the role required. */
  protected openApprove(user: SettingsUserItem) {
    this.editing.set(user);
    this.draft.set({ roleId: '', allBranches: true, branchIds: [] });
    this.resetForm();
    this.formOpen.set(true);
  }

  protected openEdit(user: SettingsUserItem) {
    this.editing.set(user);
    this.draft.set({ roleId: user.roleId ?? '', allBranches: user.allBranches, branchIds: user.branches.map((branch) => branch.id) });
    this.resetForm();
    this.formOpen.set(true);
  }

  private resetForm() {
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
  }

  protected submit() {
    const editing = this.editing();
    if (this.saving() || !editing) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    const branchIds = d.allBranches ? [] : d.branchIds;
    const approving = this.approving();
    this.saving.set(true);
    this.submitError.set(null);
    const request = approving
      ? this.api.approveUser(editing.membershipId, { roleId: d.roleId, allBranches: d.allBranches, branchIds })
      : this.api.updateMembership(editing.membershipId, { roleId: d.roleId, allBranches: d.allBranches, branchIds });
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(approving ? 'Usuario habilitado.' : 'Usuario actualizado.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected readonly rejectTarget = signal<SettingsUserItem | null>(null);
  protected readonly rejectOpen = signal(false);

  protected askReject(user: SettingsUserItem) {
    this.rejectTarget.set(user);
    this.rejectOpen.set(true);
  }

  protected reject() {
    const user = this.rejectTarget();
    if (!user) return;
    this.rejectOpen.set(false);
    this.api.rejectUser(user.membershipId).subscribe({
      next: () => {
        this.toast.success('Solicitud rechazada.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }

  /** Deletes a rejected request so the person may ask again. */
  protected removeRequest(user: SettingsUserItem) {
    this.api.removeUserRequest(user.membershipId).subscribe({
      next: () => {
        this.toast.success('Solicitud quitada: la persona puede volver a pedir acceso.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }

  protected readonly sessionsTarget = signal<SettingsUserItem | null>(null);
  protected readonly sessionsOpen = signal(false);

  protected askRevokeSessions(user: SettingsUserItem) {
    this.sessionsTarget.set(user);
    this.sessionsOpen.set(true);
  }

  protected revokeSessions() {
    const user = this.sessionsTarget();
    if (!user) return;
    this.sessionsOpen.set(false);
    this.api.revokeUserSessions(user.membershipId).subscribe({
      next: () => this.toast.success('Sesiones cerradas.'),
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }

  /** Lets an e-mail locked by failed attempts try again. */
  protected unlock(user: SettingsUserItem) {
    this.api.unlockUser(user.membershipId).subscribe({
      next: () => {
        this.toast.success('Usuario desbloqueado.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }

  protected readonly passwordTarget = signal<SettingsUserItem | null>(null);
  protected readonly passwordConfirmOpen = signal(false);
  protected readonly settingPassword = signal(false);
  /** The temporary password just set: shown once, then gone. */
  protected readonly temporaryPassword = signal<string | null>(null);
  protected readonly passwordResultOpen = signal(false);

  protected askTemporaryPassword(user: SettingsUserItem) {
    this.passwordTarget.set(user);
    this.passwordConfirmOpen.set(true);
  }

  protected setTemporaryPassword() {
    const user = this.passwordTarget();
    if (!user || this.settingPassword()) return;
    this.settingPassword.set(true);
    this.api.setTemporaryPassword(user.membershipId).subscribe({
      next: ({ password }) => {
        this.settingPassword.set(false);
        this.passwordConfirmOpen.set(false);
        this.temporaryPassword.set(password);
        this.passwordResultOpen.set(true);
      },
      error: (err: unknown) => {
        this.settingPassword.set(false);
        this.passwordConfirmOpen.set(false);
        this.toast.danger(settingsMessage(problemOf(err)));
      },
    });
  }

  protected async copyPassword() {
    const password = this.temporaryPassword();
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      this.toast.success('Contraseña copiada.');
    } catch {
      this.toast.danger('No pudimos copiarla: anótala antes de cerrar.');
    }
  }

  protected closePasswordResult() {
    this.passwordResultOpen.set(false);
    this.temporaryPassword.set(null);
  }

  protected toggle(user: SettingsUserItem) {
    const active = user.status === 'ACTIVE';
    (active ? this.api.deactivateUser(user.membershipId) : this.api.reactivateUser(user.membershipId)).subscribe({
      next: () => {
        this.toast.success(active ? 'Usuario desactivado.' : 'Usuario reactivado.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }
}

function statusCell(user: SettingsUserItem) {
  if (user.status === 'ACTIVE' && user.lockedUntil) return { label: 'Bloqueado', status: 'warning' as const };
  if (user.status === 'ACTIVE') return { label: 'Activo', status: 'success' as const };
  if (user.status === 'PENDING') return { label: 'Pendiente', status: 'warning' as const };
  if (user.status === 'REJECTED') return { label: 'Rechazado', status: 'danger' as const };
  return { label: 'Inactivo', status: 'idle' as const };
}
