import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { PermissionGroup, RoleItem } from '@rodasoft/domain';
import {
  AccordionComponent,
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
  RowActionComponent,
  RowMenuItem,
  RS_PERMISSIONS,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Rol' },
  { key: 'users', label: 'Usuarios', type: 'number' },
  { key: 'permissions', label: 'Permisos', type: 'number' },
  { key: 'kind', label: 'Tipo', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

type Mode = 'create' | 'duplicate' | 'rename';
const FORM_TITLES: Record<Mode, string> = { create: 'Nuevo rol', duplicate: 'Duplicar rol', rename: 'Renombrar rol' };

/** HU-CFG-02 · Roles and permissions: the matrix of permissions per module, and create / duplicate / rename / delete a role. */
@Component({
  selector: 'rs-settings-roles-page',
  imports: [
    AccordionComponent,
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
    RowActionComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './roles.page.html',
  styleUrl: '../settings-list.scss',
})
export class RolesPage {
  private readonly api = inject(SettingsApi);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Roles y permisos' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly roles = signal<readonly RoleItem[]>([]);
  protected readonly groups = signal<readonly PermissionGroup[]>([]);

  /** The role whose matrix is open, and the permissions checked in it (not saved yet). */
  protected readonly selectedId = signal<string | null>(null);
  protected readonly checked = signal<ReadonlySet<string>>(new Set());
  protected readonly savingMatrix = signal(false);
  protected readonly matrixError = signal<string | null>(null);

  protected readonly selected = computed(() => this.roles().find((role) => role.id === this.selectedId()) ?? null);
  protected readonly dirty = computed(() => {
    const role = this.selected();
    if (!role) return false;
    const now = this.checked();
    return now.size !== role.permissions.length || role.permissions.some((permission) => !now.has(permission));
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.roles().map((role) => ({
      id: role.id,
      label: role.name,
      cells: {
        name: role.description ? `${role.name} · ${role.description}` : role.name,
        users: role.userCount,
        permissions: role.permissions.length,
        kind: role.isSystem ? { label: 'Del sistema', status: 'info' as const } : { label: 'Personalizado', status: 'idle' as const },
      },
    })),
  );

  protected readonly formOpen = signal(false);
  protected readonly mode = signal<Mode>('create');
  protected readonly formTitle = computed(() => FORM_TITLES[this.mode()]);
  protected readonly target = signal<RoleItem | null>(null);
  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly nameError = computed(() => (this.submitted() && !this.name().trim() ? 'Escribe el nombre del rol.' : ''));

  protected readonly deleting = signal<RoleItem | null>(null);
  protected readonly deleteOpen = signal(false);
  protected readonly deleteError = signal<string | null>(null);

  constructor() {
    this.reload();
  }

  protected roleOf(id: string): RoleItem | undefined {
    return this.roles().find((role) => role.id === id);
  }

  protected reload(keepSelection = true) {
    this.state.set('loading');
    this.api.roles().subscribe({
      next: (roles) => {
        this.roles.set(roles);
        if (!keepSelection || !roles.some((role) => role.id === this.selectedId())) this.selectedId.set(null);
        else this.resetChecked();
        this.loadGroups();
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private loadGroups() {
    if (this.groups().length) {
      this.state.set('ready');
      return;
    }
    this.api.permissionGroups().subscribe({
      next: (groups) => {
        this.groups.set(groups);
        this.state.set('ready');
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown) {
    const problem = problemOf(err);
    this.errorMessage.set(settingsMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }

  private resetChecked() {
    this.checked.set(new Set(this.selected()?.permissions ?? []));
    this.matrixError.set(null);
  }

  /** Actions of a role; changing it needs `settings.roles.manage`, and a system role can be neither renamed nor deleted. */
  protected menuFor(role: RoleItem): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'open', label: 'Ver permisos', icon: 'eye', testId: `role-open-${role.key}` }];
    if (!this.permissions().has('settings.roles.manage')) return items;
    items.push({ key: 'duplicate', label: 'Duplicar', icon: 'copy', testId: `role-duplicate-${role.key}` });
    if (!role.isSystem) {
      items.push({ key: 'rename', label: 'Renombrar', icon: 'edit', testId: `role-rename-${role.key}` });
      items.push({ key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, testId: `role-delete-${role.key}` });
    }
    return items;
  }

  protected onAction(role: RoleItem, key: string): void {
    if (key === 'open') this.select(role);
    else if (key === 'duplicate') this.openForm('duplicate', role);
    else if (key === 'rename') this.openForm('rename', role);
    else if (key === 'delete') this.askDelete(role);
  }

  protected select(role: RoleItem) {
    this.selectedId.set(role.id);
    this.resetChecked();
  }

  protected isChecked(key: string): boolean {
    return this.checked().has(key);
  }

  protected toggle(key: string, on: boolean) {
    this.checked.update((set) => {
      const next = new Set(set);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  protected moduleCount(group: PermissionGroup): number {
    return group.permissions.filter((permission) => this.checked().has(permission.key)).length;
  }

  protected allInModule(group: PermissionGroup): boolean {
    return this.moduleCount(group) === group.permissions.length;
  }

  protected toggleModule(group: PermissionGroup, on: boolean) {
    this.checked.update((set) => {
      const next = new Set(set);
      for (const permission of group.permissions) {
        if (on) next.add(permission.key);
        else next.delete(permission.key);
      }
      return next;
    });
  }

  protected discard() {
    this.resetChecked();
  }

  protected saveMatrix() {
    const role = this.selected();
    if (!role || this.savingMatrix()) return;
    this.savingMatrix.set(true);
    this.matrixError.set(null);
    this.api.setRolePermissions(role.id, [...this.checked()]).subscribe({
      next: () => {
        this.savingMatrix.set(false);
        this.toast.success('Permisos guardados.');
        this.reload();
      },
      error: (err: unknown) => {
        this.savingMatrix.set(false);
        this.matrixError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected openForm(mode: Mode, role: RoleItem | null = null) {
    this.mode.set(mode);
    this.target.set(role);
    this.name.set(mode === 'rename' ? (role?.name ?? '') : mode === 'duplicate' ? `${role?.name ?? ''} (copia)` : '');
    this.description.set(mode === 'rename' ? (role?.description ?? '') : '');
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
    this.formOpen.set(true);
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.nameError()) return;
    const mode = this.mode();
    const target = this.target();
    const body = { name: this.name().trim(), description: this.description().trim() || null };
    this.saving.set(true);
    this.submitError.set(null);
    const request =
      mode === 'rename' && target
        ? this.api.updateRole(target.id, body)
        : this.api.createRole({ ...body, ...(mode === 'duplicate' && target ? { copyFromRoleId: target.id } : {}) });
    request.subscribe({
      next: (role) => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(mode === 'rename' ? 'Rol actualizado.' : 'Rol creado.');
        if (mode !== 'rename') this.selectedId.set(role.id);
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(settingsMessage(problemOf(err)));
      },
    });
  }

  protected askDelete(role: RoleItem) {
    this.deleting.set(role);
    this.deleteError.set(null);
    this.deleteOpen.set(true);
  }

  protected confirmDelete() {
    const role = this.deleting();
    if (!role) return;
    this.api.deleteRole(role.id).subscribe({
      next: () => {
        this.deleteOpen.set(false);
        this.toast.success('Rol eliminado.');
        this.reload();
      },
      error: (err: unknown) => this.deleteError.set(settingsMessage(problemOf(err))),
    });
  }
}
