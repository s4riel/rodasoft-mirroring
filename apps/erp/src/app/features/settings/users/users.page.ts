import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RoleItem, SettingsUserItem, SettingsUserStatus } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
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
  { value: 'ACTIVE', label: 'Activos' },
  { value: 'INVITED', label: 'Invitados' },
  { value: 'INACTIVE', label: 'Inactivos' },
];

type Draft = { email: string; name: string; roleId: string; allBranches: boolean; branchIds: string[] };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** HU-CFG-02 · Users: list with filters, invitations (e-mail + role + branches), role and branch changes, deactivation. */
@Component({
  selector: 'rs-settings-users-page',
  imports: [
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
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

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Usuarios' }];
  protected readonly columns = COLUMNS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly users = signal<readonly SettingsUserItem[]>([]);
  protected readonly roles = signal<readonly RoleItem[]>([]);

  protected readonly search = signal('');
  protected readonly statusFilter = signal<unknown>('');
  protected readonly roleFilter = signal<unknown>('');

  protected readonly roleOptions = computed<SelectOption[]>(() => this.roles().map((role) => ({ value: role.id, label: role.name })));
  protected readonly roleFilterOptions = computed<SelectOption[]>(() => [{ value: '', label: 'Todos los roles' }, ...this.roleOptions()]);
  protected readonly branchOptions = computed(() => this.ctx.branches().map((branch) => ({ id: branch.id, name: branch.name })));

  /** The user being edited; `null` with the form open is an invitation. */
  protected readonly editing = signal<SettingsUserItem | null>(null);
  protected readonly formOpen = signal(false);
  protected readonly draft = signal<Draft>({ email: '', name: '', roleId: '', allBranches: true, branchIds: [] });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly errors = computed(() => {
    const errors: Partial<Record<'email' | 'name' | 'roleId' | 'branchIds', string>> = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!this.editing()) {
      if (!EMAIL.test(d.email.trim())) errors.email = 'Escribe un correo válido.';
      if (!d.name.trim()) errors.name = 'Escribe el nombre.';
    }
    if (!d.roleId) errors.roleId = 'Elige un rol.';
    if (!d.allBranches && d.branchIds.length === 0) errors.branchIds = 'Elige al menos una sucursal o marca todas.';
    return errors;
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.users().map((user) => ({
      id: user.membershipId,
      label: user.name,
      cells: {
        name: `${user.name} · ${user.email}`,
        role: user.roleName,
        branches: user.allBranches ? 'Todas' : user.branches.map((branch) => branch.name).join(', ') || '—',
        lastLogin: user.status === 'INVITED' ? (user.invitationExpired ? 'Invitación vencida' : `Vence ${formatInstant(user.invitationExpiresAt)}`) : formatInstant(user.lastLoginAt),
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

  protected openInvite() {
    this.editing.set(null);
    this.draft.set({ email: '', name: '', roleId: '', allBranches: true, branchIds: [] });
    this.resetForm();
    this.formOpen.set(true);
  }

  protected openEdit(user: SettingsUserItem) {
    this.editing.set(user);
    this.draft.set({ email: user.email, name: user.name, roleId: user.roleId, allBranches: user.allBranches, branchIds: user.branches.map((branch) => branch.id) });
    this.resetForm();
    this.formOpen.set(true);
  }

  private resetForm() {
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    const branchIds = d.allBranches ? [] : d.branchIds;
    const editing = this.editing();
    this.saving.set(true);
    this.submitError.set(null);
    const request = editing
      ? this.api.updateMembership(editing.membershipId, { roleId: d.roleId, allBranches: d.allBranches, branchIds })
      : this.api.inviteUser({ email: d.email.trim().toLowerCase(), name: d.name.trim(), roleId: d.roleId, allBranches: d.allBranches, branchIds });
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(editing ? 'Usuario actualizado.' : 'Invitación enviada.');
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected resend(user: SettingsUserItem) {
    this.api.resendInvitation(user.membershipId).subscribe({
      next: () => {
        this.toast.success('Invitación reenviada.');
        this.reload();
      },
      error: (err: unknown) => this.toast.danger(settingsMessage(problemOf(err))),
    });
  }

  protected toggle(user: SettingsUserItem) {
    const active = user.status !== 'INACTIVE';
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
  if (user.status === 'ACTIVE') return { label: 'Activo', status: 'success' as const };
  if (user.status === 'INVITED') return user.invitationExpired ? { label: 'Invitación vencida', status: 'danger' as const } : { label: 'Invitado', status: 'warning' as const };
  return { label: 'Inactivo', status: 'idle' as const };
}
