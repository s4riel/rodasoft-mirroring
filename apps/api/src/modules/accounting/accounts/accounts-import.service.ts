import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACCOUNT_NATURE_LABELS,
  ACCOUNT_TYPE_LABELS,
  CASH_FLOW_CLASS_LABELS,
  CHART_IMPORT_COLUMNS,
  STATEMENT_SECTION_LABELS,
  CHART_STATUS_LABELS,
  CHART_IMPORT_MAX_ROWS,
  compareAccountCodes,
  isChartHeaderRow,
  validateChartRows,
  type ChartImportAccount,
  type ChartImportSummary,
} from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { readListFile, type ListUploadFile } from '../../inventory/list-file';
import { safeText, XLSX_TYPE } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { AccountsService } from './accounts.service';

export interface ExportedFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

const yesNo = (value: boolean): string => (value ? 'Sí' : 'No');
/** A role can only point to an account that accepts entries and is active. */
const isMappable = (account: ChartImportAccount | undefined): boolean => !!account && account.postable && account.status === 'ACTIVE';

/**
 * Excel import and export of the chart (HU-CON-07). An import replaces the whole chart in one transaction, under the company's lock, and only while
 * the company has no posted entry. The setup (account mappings) is kept for every account whose code is still there; the others are cleared and listed.
 */
@Injectable()
export class AccountsImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly accounts: AccountsService,
  ) {}

  /** The template: the header, a few example rows and a sheet with the rules. */
  async template(): Promise<ExportedFile> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Plan de cuentas');
    sheet.addRow([...CHART_IMPORT_COLUMNS]).font = { bold: true };
    sheet.addRow(['1', 'ACTIVO', 'Activo', 'Deudora', 'BOB', 'No', 'No', '', CHART_STATUS_LABELS.ACTIVE]);
    sheet.addRow(['1.1', 'Activo corriente', 'Activo', 'Deudora', 'BOB', 'No', 'No', '', CHART_STATUS_LABELS.ACTIVE]);
    sheet.addRow(['1.1.1', 'Disponible', 'Activo', 'Deudora', 'BOB', 'No', 'No', '', CHART_STATUS_LABELS.ACTIVE]);
    sheet.addRow(['1.1.1.01', 'Caja', 'Activo', 'Deudora', 'BOB', 'No', 'No', CASH_FLOW_CLASS_LABELS.CASH, CHART_STATUS_LABELS.ACTIVE]);
    sheet.columns.forEach((column) => (column.width = 24));
    const rules = workbook.addWorksheet('Instrucciones');
    const mask = await this.settings.get('accounting.accountCodeMask');
    for (const line of [
      'Una fila por cuenta; el código lleva la jerarquía (la cuenta 1.1.1 es hija de 1.1).',
      `Formato del código según la configuración: ${mask.map((digits) => '9'.repeat(digits)).join('.')} (hasta ${mask.length} niveles).`,
      'Toda cuenta padre debe estar en el archivo. Solo las cuentas sin hijas reciben asientos.',
      'Tipo: Activo, Pasivo, Patrimonio, Ingreso o Gasto. Si se deja vacío se toma del primer dígito del código.',
      'Naturaleza: Deudora o Acreedora. Si se deja vacía se deduce del tipo.',
      'Moneda: BOB o USD. Exige tercero y Exige centro de costo: Sí o No.',
      `Flujo de efectivo (opcional): ${Object.values(CASH_FLOW_CLASS_LABELS).join(', ')}.`,
      'Estado: Activa o Inactiva (vacío = Activa). Una cuenta activa no puede depender de una inactiva.',
      'Importar reemplaza todo el plan de cuentas y solo es posible mientras la empresa no tenga asientos contabilizados.',
    ]) {
      rules.addRow([line]);
    }
    rules.getColumn(1).width = 120;
    return { filename: 'plantilla-plan-de-cuentas.xlsx', contentType: XLSX_TYPE, content: Buffer.from(await workbook.xlsx.writeBuffer()) };
  }

  /** The chart as the template, so exporting and importing again changes nothing. */
  async export(): Promise<ExportedFile> {
    const rows = await this.prisma.tenant.account.findMany();
    rows.sort((a, b) => compareAccountCodes(a.code, b.code));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Plan de cuentas');
    sheet.addRow([...CHART_IMPORT_COLUMNS]).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([
        row.code,
        safeText(row.name),
        ACCOUNT_TYPE_LABELS[row.type],
        ACCOUNT_NATURE_LABELS[row.nature],
        row.currency,
        yesNo(row.requiresParty),
        yesNo(row.requiresCostCenter),
        row.cashFlowClass ? CASH_FLOW_CLASS_LABELS[row.cashFlowClass] : '',
        CHART_STATUS_LABELS[row.status],
        row.statementSection ? STATEMENT_SECTION_LABELS[row.statementSection] : '',
      ]);
    }
    sheet.columns.forEach((column) => (column.width = 24));
    await this.audit.log({ action: 'accounting.chart.export', entity: 'Account', after: { rows: rows.length } });
    return { filename: 'plan-de-cuentas.xlsx', contentType: XLSX_TYPE, content: Buffer.from(await workbook.xlsx.writeBuffer()) };
  }

  /** Validates the file and says what would change, writing nothing. */
  async dryRun(file: ListUploadFile | undefined): Promise<ChartImportSummary> {
    return this.run(file, true);
  }

  /** Replaces the chart. Refused (`CHART_IMPORT_LOCKED`) once the company has posted entries or when the file has errors. */
  async commit(file: ListUploadFile | undefined): Promise<ChartImportSummary> {
    return this.run(file, false);
  }

  private async run(file: ListUploadFile | undefined, dryRun: boolean): Promise<ChartImportSummary> {
    if (!file) throw accountingErrors.fileRequired();
    const mask = await this.settings.get('accounting.accountCodeMask');
    const text = await readListFile(file, CHART_IMPORT_COLUMNS.length);
    const lines = text === '' ? [] : text.split('\n').map((line) => line.split('\t'));
    const body = lines.length > 0 && isChartHeaderRow(lines[0] as string[]) ? lines.slice(1) : lines;
    if (body.length > CHART_IMPORT_MAX_ROWS) throw accountingErrors.importTooManyRows(CHART_IMPORT_MAX_ROWS);
    const offset = lines.length - body.length;
    const { accounts, errors } = validateChartRows(
      body.map((cells, index) => ({ row: index + 1 + offset, cells })),
      mask,
    );
    const locked = await this.accounts.hasPostedEntries();
    const clearedMappings = await this.clearedMappings(accounts);
    const summary: ChartImportSummary = { dryRun, total: body.length, valid: accounts.length, created: 0, errors, clearedMappings, locked };
    if (dryRun) return summary;
    if (locked) throw accountingErrors.chartImportLocked();
    if (errors.length > 0 || accounts.length === 0) {
      if (accounts.length === 0 && errors.length === 0) throw accountingErrors.importEmpty();
      return summary;
    }
    return { ...summary, created: await this.replace(accounts) };
  }

  /** Roles whose current account code is not in the file (or would not accept entries there). */
  private async clearedMappings(accounts: ChartImportAccount[]): Promise<string[]> {
    const byCode = new Map(accounts.map((account) => [account.code, account]));
    const mapped = await this.prisma.tenant.accountMapping.findMany({ where: { accountId: { not: null } }, include: { account: { select: { code: true } } } });
    return mapped.filter((row) => !isMappable(byCode.get(row.account?.code ?? ''))).map((row) => row.role).sort();
  }

  private async replace(accounts: ChartImportAccount[]): Promise<number> {
    const companyId = this.cls.get('companyId') ?? '';
    const sorted = [...accounts].sort((a, b) => a.level - b.level || compareAccountCodes(a.code, b.code));
    try {
      return await this.prisma.tenant.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`acct-chart:${companyId}`}))`;
          // the check is repeated under the lock: an entry posted while the file was read must win
          if (await this.accounts.hasPostedEntries(tx)) throw accountingErrors.chartImportLocked();

          const previous = await tx.accountMapping.findMany({ where: { accountId: { not: null } }, include: { account: { select: { code: true } } } });
          await tx.accountMapping.updateMany({ where: { accountId: { not: null } }, data: { accountId: null } });
          // the asset categories point to accounts: with assets on them the chart is locked, without them they are re-created on the new accounts (by code)
          if ((await tx.fixedAsset.count()) > 0) throw accountingErrors.chartImportLocked();
          const categories = await tx.assetCategory.findMany({ include: { assetAccount: { select: { code: true } }, accumulatedAccount: { select: { code: true } }, expenseAccount: { select: { code: true } } } });
          await tx.assetCategory.deleteMany({});
          const before = await tx.account.count();
          for (let level = 5; level >= 1; level--) await tx.account.deleteMany({ where: { level } });

          const ids = new Map<string, string>();
          for (let level = 1; level <= 5; level++) {
            const rows = sorted.filter((account) => account.level === level);
            if (rows.length === 0) continue;
            await tx.account.createMany({
              data: rows.map((account) => {
                const id = randomUUID();
                ids.set(account.code, id);
                return {
                  id,
                  companyId,
                  code: account.code,
                  name: account.name,
                  level: account.level,
                  parentId: account.parentCode ? (ids.get(account.parentCode) ?? null) : null,
                  type: account.type,
                  nature: account.nature,
                  isPostable: account.postable,
                  currency: account.currency,
                  requiresParty: account.requiresParty,
                  requiresCostCenter: account.requiresCostCenter,
                  cashFlowClass: account.cashFlowClass,
                  statementSection: account.statementSection,
                  status: account.status,
                };
              }),
            });
          }
          // the setup follows the accounts that are still there
          const postable = new Map(accounts.filter((account) => isMappable(account)).map((account) => [account.code, ids.get(account.code) as string]));
          const cleared: string[] = [];
          for (const row of previous) {
            const accountId = postable.get(row.account?.code ?? '');
            if (accountId) await tx.accountMapping.update({ where: { id: row.id }, data: { accountId } });
            else cleared.push(row.role);
          }
          for (const { assetAccount, accumulatedAccount, expenseAccount, ...category } of categories) {
            const assetAccountId = postable.get(assetAccount.code);
            const accumulatedAccountId = accumulatedAccount ? postable.get(accumulatedAccount.code) : null;
            if (!assetAccountId || (category.depreciable && !accumulatedAccountId)) continue;
            await tx.assetCategory.create({ data: { ...category, assetAccountId, accumulatedAccountId: accumulatedAccountId ?? null, expenseAccountId: (expenseAccount ? postable.get(expenseAccount.code) : null) ?? null } });
          }
          await this.audit.log(
            { action: 'accounting.chart.import', entity: 'Account', after: { before, created: sorted.length, clearedMappings: cleared.sort() } },
            tx as unknown as Prisma.TransactionClient,
          );
          return sorted.length;
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
    } catch (error) {
      // an account that a draft entry still points to cannot go: the chart is as locked as with posted entries
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw accountingErrors.chartImportLocked();
      throw error;
    }
  }
}
