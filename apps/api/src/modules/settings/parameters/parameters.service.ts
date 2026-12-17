import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  checkSettingInput,
  COMPANY_SETTING_DEFAULTS,
  COMPANY_SETTING_META,
  type CompanySettingKey,
  type ParameterItem,
  type ParametersResponse,
  SETTING_SECTIONS,
  settingOrDefault,
  settingSection,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { settingsErrors } from '../settings.errors';

const KEYS = Object.keys(COMPANY_SETTING_DEFAULTS) as CompanySettingKey[];
const isKey = (key: string): key is CompanySettingKey => key in COMPANY_SETTING_DEFAULTS;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The company settings editor (HU-CFG, "Parámetros"): every `CompanySettings` key, its default, and validated writes. */
@Injectable()
export class ParametersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<ParametersResponse> {
    const rows = await this.prisma.tenant.companySetting.findMany({ select: { key: true, value: true } });
    const stored = new Map(rows.map((row) => [row.key, row.value]));
    const sections = SETTING_SECTIONS.map((section) => ({
      prefix: section.prefix,
      title: section.title,
      items: KEYS.filter((key) => settingSection(key) === section.prefix).map((key) => this.present(key, stored.has(key) ? stored.get(key) : undefined)),
    })).filter((section) => section.items.length > 0);
    return { sections };
  }

  /** Saves a batch (a section): nothing is written unless every value is valid. */
  async update(input: { values?: Record<string, unknown>; reset?: string[] }): Promise<ParametersResponse> {
    const values = Object.entries(input.values ?? {});
    const reset = [...new Set(input.reset ?? [])];
    const clean = new Map<CompanySettingKey, unknown>();
    for (const [key, value] of values) {
      if (!isKey(key)) throw settingsErrors.settingUnknown(key);
      const checked = checkSettingInput(key, value);
      if ('error' in checked) throw this.refuse(checked.error, key);
      clean.set(key, checked.value);
    }
    for (const key of reset) if (!isKey(key)) throw settingsErrors.settingUnknown(key);
    const userId = this.cls.get('userId') ?? null;
    const companyId = this.cls.get('companyId') ?? '';
    await this.prisma.tenant.$transaction(async (tx) => {
      const keys = [...clean.keys(), ...(reset as CompanySettingKey[])];
      const current = await tx.companySetting.findMany({ where: { key: { in: keys } }, select: { key: true, value: true } });
      const before = new Map(current.map((row) => [row.key as CompanySettingKey, settingOrDefault(row.key as CompanySettingKey, row.value)]));
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      const toDelete: string[] = [...(reset as CompanySettingKey[])];
      const writeKeys: string[] = [];
      const writeValues: string[] = [];
      for (const [key, value] of clean) {
        const was = before.get(key) ?? COMPANY_SETTING_DEFAULTS[key];
        if (value === null) toDelete.push(key);
        else {
          writeKeys.push(key);
          writeValues.push(JSON.stringify(value));
        }
        const now = value === null ? COMPANY_SETTING_DEFAULTS[key] : value;
        if (!same(was, now)) changes[key] = { before: was, after: now };
      }
      for (const key of reset as CompanySettingKey[]) {
        const was = before.get(key) ?? COMPANY_SETTING_DEFAULTS[key];
        if (!same(was, COMPANY_SETTING_DEFAULTS[key])) changes[key] = { before: was, after: COMPANY_SETTING_DEFAULTS[key] };
      }
      // set-based writes: one DELETE and one upsert for the whole batch instead of one statement per key
      if (toDelete.length) await tx.companySetting.deleteMany({ where: { key: { in: toDelete } } });
      if (writeKeys.length) {
        await tx.$executeRaw`
          INSERT INTO company_settings (id, company_id, key, value, updated_by_id, updated_at)
          SELECT gen_random_uuid(), ${companyId}::uuid, t.key, t.value::jsonb, ${userId}::uuid, now()
          FROM unnest(${writeKeys}::text[], ${writeValues}::text[]) AS t(key, value)
          ON CONFLICT (company_id, key) DO UPDATE
            SET value = EXCLUDED.value, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`;
      }
      if (Object.keys(changes).length) {
        await this.audit.log({ action: 'settings.parameters.update', entity: 'CompanySetting', before: mapOf(changes, 'before'), after: mapOf(changes, 'after') }, tx as unknown as Prisma.TransactionClient);
      }
    });
    return this.list();
  }

  private present(key: CompanySettingKey, stored: unknown): ParameterItem {
    const meta = COMPANY_SETTING_META[key];
    const value = settingOrDefault(key, stored);
    return {
      key,
      section: settingSection(key),
      label: meta.label,
      help: meta.help,
      control: meta.control,
      options: meta.options ?? [],
      nullable: !!meta.nullable,
      managedIn: meta.managedIn ?? null,
      unit: meta.unit ?? null,
      unsupported: meta.unsupported ?? [],
      value,
      defaultValue: COMPANY_SETTING_DEFAULTS[key],
      isDefault: same(value, COMPANY_SETTING_DEFAULTS[key]),
    };
  }

  private refuse(error: string, key: string): Error {
    if (error === 'SETTING_NOT_SUPPORTED') return settingsErrors.settingNotSupported(key);
    if (error === 'SETTING_READONLY') return settingsErrors.settingReadOnly(key);
    if (error === 'POSTING_MODE_NOT_SUPPORTED') return settingsErrors.postingModeNotSupported(key);
    return settingsErrors.settingInvalid(key);
  }
}

function mapOf(changes: Record<string, { before: unknown; after: unknown }>, side: 'before' | 'after'): Record<string, unknown> {
  return Object.fromEntries(Object.entries(changes).map(([key, change]) => [key, change[side]]));
}
