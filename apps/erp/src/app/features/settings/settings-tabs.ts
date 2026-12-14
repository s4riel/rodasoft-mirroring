import type { Permission } from '@rodasoft/domain';

/** One tab of the Settings section: its route and who sees it. */
export interface SettingsTab {
  key: string;
  /** Tab label (Spanish, UI content). */
  label: string;
  /** Child route of `/settings`. */
  path: string;
  /** The tab is for whoever holds at least one of these permissions. */
  permissions: readonly Permission[];
}

/** The tabs of the section, in order. Datos holds the backups (HU-CFG-07); HU-CFG-06 adds the import there. */
export const SETTINGS_TABS: readonly SettingsTab[] = [
  { key: 'overview', label: 'Resumen', path: 'overview', permissions: ['settings.company.view'] },
  { key: 'company', label: 'Empresa', path: 'company', permissions: ['settings.company.view'] },
  { key: 'branches', label: 'Sucursales', path: 'branches', permissions: ['settings.branches.manage'] },
  { key: 'users', label: 'Usuarios', path: 'users', permissions: ['settings.users.view', 'settings.users.manage'] },
  { key: 'roles', label: 'Roles y permisos', path: 'roles', permissions: ['settings.roles.manage'] },
  { key: 'taxes', label: 'Impuestos y monedas', path: 'taxes', permissions: ['settings.taxes.manage'] },
  { key: 'numbering', label: 'Numeración', path: 'numbering', permissions: ['settings.numbering.manage'] },
  { key: 'integrations', label: 'Integraciones', path: 'integrations', permissions: ['settings.integrations.manage'] },
  { key: 'data', label: 'Datos', path: 'data', permissions: ['settings.backups.view'] },
  { key: 'parameters', label: 'Parámetros', path: 'parameters', permissions: ['settings.company.edit'] },
];

export const canSeeSettingsTab = (tab: SettingsTab, can: (permission: string) => boolean): boolean => tab.permissions.some(can);
