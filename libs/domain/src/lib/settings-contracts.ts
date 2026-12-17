import type { CompanySettingKey } from './company-settings';
import type { SettingControl, SettingOption } from './company-settings-meta';
import type { Permission } from './permissions';

/** Contracts of the Settings module (HU-CFG-01…04, Parameters and Overview). */

// ── Company and branches (HU-CFG-01) ──

export interface SettingsCompany {
  id: string;
  /** Read-only: it defines the URL. */
  slug: string;
  /** Read-only: the brand of the company. */
  brand: string;
  legalName: string;
  tradeName: string;
  nit: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  hasLogo: boolean;
  /** The NIT cannot change once SIAT is in production. */
  nitLocked: boolean;
  updatedAt: string;
}

export interface UpdateCompanyInput {
  legalName?: string;
  tradeName?: string;
  nit?: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
}

export interface BranchItem {
  id: string;
  /** SIN branch code; 0 is the head office. */
  code: number;
  name: string;
  /** Short code printed inside the numbers of the branch's series (`HK`). */
  shortCode: string | null;
  address: string | null;
  city: string;
  phone: string | null;
  latitude: string | null;
  longitude: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  warehouseCount: number;
  pointOfSaleCount: number;
  isHeadOffice: boolean;
}

export interface SaveBranchInput {
  code: number;
  name: string;
  /** Optional: when it is missing, it is made from the name. */
  shortCode?: string;
  address?: string | null;
  city?: string;
  phone?: string | null;
  latitude?: string | null;
  longitude?: string | null;
}

export type UpdateBranchInput = Partial<Omit<SaveBranchInput, 'code'>>;

// ── Users and roles (HU-CFG-02) ──

export type SettingsUserStatus = 'ACTIVE' | 'PENDING' | 'REJECTED' | 'INACTIVE';

export interface SettingsUserItem {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  /** null while the access request is pending or rejected. */
  roleId: string | null;
  roleName: string | null;
  allBranches: boolean;
  branches: { id: string; name: string }[];
  status: SettingsUserStatus;
  lastLoginAt: string | null;
  /** When the person asked for access (HU-BC-14); null for people who never had to. */
  requestedAt: string | null;
  /** Password sign-in is locked by failed attempts until this moment (HU-BC-13); null when it is not. */
  lockedUntil: string | null;
  /** The role holds the permissions that make an administrator (the only people who may sign in with a password). */
  isAdmin: boolean;
  isSelf: boolean;
}

/** The temporary password an administrator set for another one: shown once, never stored in clear. */
export interface TemporaryPasswordResult {
  password: string;
}

/** Enables a pending request: the role and the branches the person may operate (HU-BC-14). */
export interface ApproveUserInput {
  roleId: string;
  allBranches: boolean;
  branchIds: string[];
}

export interface UpdateMembershipInput {
  roleId?: string;
  allBranches?: boolean;
  branchIds?: string[];
}

export interface RoleItem {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: Permission[];
}

export interface SaveRoleInput {
  name: string;
  description?: string | null;
  /** Duplicate: the role whose permissions the new one starts with. */
  copyFromRoleId?: string;
}

export interface UpdateRoleInput {
  name?: string;
  description?: string | null;
}

export interface PermissionGroup {
  module: string;
  /** Spanish label of the module. */
  label: string;
  permissions: { key: Permission; label: string }[];
}

// ── Numbering (HU-CFG-04) ──

export interface NumberingSeries {
  /** `document_sequences.key`; null for a series SIAT or the books number. */
  key: string | null;
  /** The branch of the series; null for a company-wide series and the read-only ones. */
  branchId: string | null;
  branchName: string | null;
  /** The short code of the branch, printed inside the numbers of its series. */
  branchShortCode: string | null;
  /** True when the document type has one series per branch. */
  perBranch: boolean;
  module: 'SALES' | 'PURCHASING' | 'CRM' | 'INVOICING' | 'ACCOUNTING';
  /** Spanish name of the document. */
  label: string;
  prefix: string;
  padding: number;
  /** The last number issued (0: none yet). */
  last: number;
  next: number;
  example: string;
  /** SIAT invoices and accounting vouchers: shown, not edited. */
  readOnly: boolean;
  /** Where the read-only series is numbered. */
  link: string | null;
  defaultPrefix: string;
  defaultPadding: number;
}

export interface UpdateNumberingInput {
  /** The branch of the series to change; required for a per-branch document, absent for a company-wide one. */
  branchId?: string;
  prefix?: string;
  padding?: number;
  /** The next number to issue: it must be greater than the last one used. */
  next?: number;
}

// ── Taxes and currencies (HU-CFG-03) ──

export interface TaxesInfo {
  baseCurrency: string;
  /** IVA in percent, set by law. */
  vatRate: string;
  /** IT in percent: the company setting `accounting.itRate`. */
  itRate: string;
}

// ── Parameters ──

export interface ParameterItem {
  key: CompanySettingKey;
  section: string;
  label: string;
  help: string;
  control: SettingControl;
  options: readonly SettingOption[];
  nullable: boolean;
  managedIn: { label: string; route: string } | null;
  /** Unit shown after the value of a number ("días", "Bs", "%"). */
  unit: string | null;
  unsupported: readonly unknown[];
  value: unknown;
  defaultValue: unknown;
  /** The company has no stored value (or it equals the default). */
  isDefault: boolean;
}

export interface ParametersResponse {
  sections: { prefix: string; title: string; items: ParameterItem[] }[];
}

export interface UpdateParametersInput {
  values?: Partial<Record<CompanySettingKey, unknown>>;
  /** Keys that go back to their default. */
  reset?: CompanySettingKey[];
}

// ── Overview ──

export type OverviewStatus = 'COMPLETE' | 'PENDING' | 'ATTENTION';

export interface OverviewItem {
  key: string;
  title: string;
  status: OverviewStatus;
  /** One Spanish line saying where it stands. */
  detail: string;
  /** The ERP route that owns it. */
  link: string;
  linkLabel: string;
}

export interface OverviewResponse {
  items: OverviewItem[];
}

// ── Integrations (HU-CFG-05) ──

export type MailProvider = 'SMTP' | 'RESEND';

/** `PENDING`: the test was queued and the worker has not answered yet. */
export type MailResultStatus = 'PENDING' | 'OK' | 'FAILED';

/** The company's e-mail configuration as the screen sees it: never a password or an API key, only whether one is stored. */
export interface MailSettingsView {
  /** The company has its own configuration switched on; otherwise the system variables send its e-mails. */
  enabled: boolean;
  provider: MailProvider | null;
  fromName: string | null;
  fromEmail: string | null;
  replyTo: string | null;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpSecure: boolean;
  smtpUser: string | null;
  passwordPresent: boolean;
  apiKeyPresent: boolean;
  lastTest: { status: MailResultStatus; at: string; to: string | null; error: string | null } | null;
  lastDelivery: { status: 'OK' | 'FAILED'; at: string; error: string | null } | null;
  updatedAt: string | null;
}

/** `PUT settings/integrations/mail`. A secret that is empty or missing keeps the stored one. */
export interface SaveMailSettings {
  provider: MailProvider;
  fromName: string;
  fromEmail: string;
  replyTo?: string | null;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpSecure?: boolean;
  smtpUser?: string | null;
  smtpPassword?: string | null;
  apiKey?: string | null;
}

export interface MailTestInput {
  to: string;
}

/** What `POST settings/integrations/mail/test` answers (202): the result arrives later in `MailSettingsView.lastTest`. */
export interface MailTestResult {
  status: 'PENDING';
  to: string;
  requestedAt: string;
}

export interface IntegrationsSummary {
  siat: {
    environment: 'PRODUCTION' | 'TEST';
    connection: { status: string; checkedAt: string | null };
    signature: { present: boolean; expiresAt: string | null; health: string };
    credentials: { tokenPresent: boolean; tokenExpiresAt: string | null; tokenHealth: string };
  };
  mail: MailSettingsView;
  /** Waiting for the client to choose a provider (decisions #6 and #8). */
  whatsapp: { status: 'PENDING_PROVIDER' };
  paymentGateway: { status: 'PENDING_PROVIDER' };
}

// ── Backups (HU-CFG-07) ──

export type BackupStatus = 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED';
export type BackupTrigger = 'SCHEDULED' | 'MANUAL';
/** `NONE`: no successful backup yet. `ATTENTION`: the last one is older than 26 h, or the last finished one failed. */
export type BackupHealth = 'OK' | 'ATTENTION' | 'NONE';

/** A backup as the screen sees it. The storage key never leaves the API. */
export interface BackupView {
  id: string;
  status: BackupStatus;
  trigger: BackupTrigger;
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  error: string | null;
  requestedBy: string | null;
}

export interface BackupsSummary {
  lastSucceeded: BackupView | null;
  health: BackupHealth;
  running: boolean;
  items: BackupView[];
}

/** `GET settings/backups/:id/download`. With the local driver `url` is an API path that streams the file. */
export interface BackupDownload {
  url: string;
  expiresAt: string;
}
