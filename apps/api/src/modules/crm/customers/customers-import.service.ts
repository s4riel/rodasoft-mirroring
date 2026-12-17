import { PayloadTooLargeException, UnprocessableEntityException, UnsupportedMediaTypeException } from '@nestjs/common';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  CUSTOMER_IMPORT_COLUMNS,
  CUSTOMER_IMPORT_ERRORS_HEADER,
  CUSTOMER_IMPORT_MAX_BYTES,
  CUSTOMER_IMPORT_MAX_ROWS,
  describeCustomerImportIssue,
  emptyCustomerImportRow,
  IdentityDocumentType,
  normalizeImportText,
  summarizeCustomerImport,
  validateCustomerImportRows,
  type CustomerImportCommitResponse,
  type CustomerImportField,
  type CustomerImportPreviewResponse,
  type CustomerImportRow,
  type CustomerImportRowResult,
} from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { CrmOptionsService } from '../options/crm-options.service';
import { safeText } from '../../../common/export';

/** A file as multer keeps it in memory. */
export interface ImportFile {
  buffer: Buffer;
  size: number;
  originalname: string;
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

interface ParsedSheet {
  rows: CustomerImportRow[];
  /** The text of each parsed row, to rebuild the error report. */
  cells: string[][];
  headers: string[];
  unknownColumns: string[];
}

/**
 * Excel import of customers (HU-CRM-12): template, preview with the errors of each row, commit of the valid rows in one transaction and the
 * error report. The file is sent again on each call (nothing is kept between preview and commit). Two parallel commits with the same NIT: the
 * unique constraint lets one win and the other row is reported, not lost.
 */
@Injectable()
export class CustomersImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly options: CrmOptionsService,
  ) {}

  async template(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Clientes');
    sheet.addRow(CUSTOMER_IMPORT_COLUMNS.map((column) => column.header)).font = { bold: true };
    sheet.addRow(['Minera Andina S.A.', '1023456018', 'Minería', 'vendedor@empresa.com', 'Oruro', 'Av. Minera 123', 'compras@minera.com', '71234567']);
    sheet.columns.forEach((column) => (column.width = 24));
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  async preview(file: ImportFile): Promise<CustomerImportPreviewResponse> {
    const parsed = await this.parse(file);
    const results = await this.validate(this.prisma.tenant, parsed.rows);
    return {
      summary: summarizeCustomerImport(results),
      rows: results.map((result) => ({ rowNumber: result.rowNumber, name: result.name, nit: result.nit, status: result.status, errors: result.errors })),
      unknownColumns: parsed.unknownColumns,
    };
  }

  async commit(file: ImportFile): Promise<CustomerImportCommitResponse> {
    const parsed = await this.parse(file);
    const companyId = this.cls.get('companyId') ?? '';
    const userId = this.cls.get('userId') ?? '';
    const response = await this.prisma.tenant.$transaction(async (tx) => {
      const results = await this.validate(tx, parsed.rows);
      const failed: CustomerImportCommitResponse['failed'] = [];
      let created = 0;
      for (const result of results) {
        if (result.status !== 'valid' || !result.data) continue;
        // a savepoint per row: a NIT taken by a parallel import fails this row only, not the whole file
        try {
          await tx.$executeRaw`SAVEPOINT customer_row`;
          await tx.customer.create({
            data: {
              companyId,
              name: result.data.name,
              documentType: IdentityDocumentType.NIT,
              documentNumber: result.data.nit,
              sectorId: result.data.sectorId,
              // a customer without seller would be invisible to every seller under `crm.visibility = OWN`: it goes to the importer
              assignedUserId: result.data.assignedUserId ?? userId,
              city: result.data.city,
              address: result.data.address,
              email: result.data.email,
              phone: result.data.phone,
              createdById: userId,
              updatedById: userId,
            },
          });
          await tx.$executeRaw`RELEASE SAVEPOINT customer_row`;
          created += 1;
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT customer_row`;
          failed.push({ rowNumber: result.rowNumber, errors: ['CUSTOMER_EXISTS'] });
        }
      }
      const skipped = results.length - created - failed.length;
      await this.audit.log(
        { action: 'crm.customer.import', entity: 'Customer', after: { file: file.originalname, created, skipped, failed: failed.length } },
        tx as unknown as Prisma.TransactionClient,
      );
      return { created, skipped, failed };
    }, { timeout: 120_000, maxWait: 10_000 });
    return response;
  }

  /** An .xlsx with the rows that have errors, the original cells first and the problems in an "Errores" column. */
  async errorReport(file: ImportFile): Promise<Buffer> {
    const parsed = await this.parse(file);
    const results = await this.validate(this.prisma.tenant, parsed.rows);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Errores');
    sheet.addRow([...parsed.headers, CUSTOMER_IMPORT_ERRORS_HEADER]).font = { bold: true };
    results.forEach((result, index) => {
      if (result.status === 'valid') return;
      sheet.addRow([...(parsed.cells[index] ?? []).map(safeText), result.errors.map(describeCustomerImportIssue).join('; ')]);
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  private async validate(db: Pick<TenantTransaction, 'customer'>, rows: CustomerImportRow[]): Promise<CustomerImportRowResult[]> {
    const [sectors, sellers, existing] = await Promise.all([
      this.prisma.tenant.customerSector.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true } }),
      this.options.sellers(),
      db.customer.findMany({ where: { documentType: IdentityDocumentType.NIT }, select: { documentNumber: true } }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: sellers.map((seller) => seller.id) } }, select: { id: true, email: true } });
    return validateCustomerImportRows(rows, {
      sectors: new Map(sectors.map((sector) => [normalizeImportText(sector.name), sector.id])),
      sellers: new Map(users.map((user) => [user.email.toLowerCase(), user.id])),
      existingNits: new Set(existing.map((customer) => customer.documentNumber)),
    });
  }

  /** Reads the first sheet: header in row 1, one customer per row. Blank rows are skipped, the others keep their sheet number. */
  private async parse(file: ImportFile): Promise<ParsedSheet> {
    if (file.size > CUSTOMER_IMPORT_MAX_BYTES) throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: 'The file is larger than the limit' });
    if (file.buffer.length < ZIP_MAGIC.length || !file.buffer.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)) {
      throw new UnsupportedMediaTypeException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Only .xlsx files are accepted' });
    }
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(file.buffer as unknown as ArrayBuffer);
    } catch {
      throw new UnprocessableEntityException({ code: 'IMPORT_INVALID_TEMPLATE', message: 'The file cannot be read as an Excel workbook' });
    }
    const worksheet = workbook.worksheets[0];
    if (!worksheet || worksheet.rowCount < 1) throw new UnprocessableEntityException({ code: 'IMPORT_INVALID_TEMPLATE', message: 'The sheet has no header row' });

    const headers: string[] = [];
    worksheet.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
      headers[col - 1] = cellText(cell.value);
    });
    for (let i = 0; i < headers.length; i++) headers[i] ??= '';
    const fields = new Map<number, CustomerImportField>();
    const known = new Map(CUSTOMER_IMPORT_COLUMNS.map((column) => [normalizeImportText(column.header), column.field]));
    const unknownColumns: string[] = [];
    headers.forEach((header, index) => {
      const field = known.get(normalizeImportText(header));
      if (field) fields.set(index, field);
      else if (header.trim()) unknownColumns.push(header);
    });
    const missing = CUSTOMER_IMPORT_COLUMNS.filter((column) => column.required && ![...fields.values()].includes(column.field)).map((column) => column.header);
    if (missing.length) throw new UnprocessableEntityException({ code: 'IMPORT_INVALID_TEMPLATE', message: 'The sheet lacks required columns', details: { missing } });
    if (worksheet.rowCount > CUSTOMER_IMPORT_MAX_ROWS + 1000) {
      throw new UnprocessableEntityException({ code: 'IMPORT_TOO_MANY_ROWS', message: 'The file has too many rows', details: { max: CUSTOMER_IMPORT_MAX_ROWS } });
    }
    const rows: CustomerImportRow[] = [];
    const cells: string[][] = [];
    for (let n = 2; n <= worksheet.rowCount; n++) {
      const line = headers.map((_, i) => cellText(worksheet.getRow(n).getCell(i + 1).value));
      if (line.every((cell) => cell.trim() === '')) continue;
      if (rows.length >= CUSTOMER_IMPORT_MAX_ROWS) {
        throw new UnprocessableEntityException({ code: 'IMPORT_TOO_MANY_ROWS', message: 'The file has too many rows', details: { max: CUSTOMER_IMPORT_MAX_ROWS } });
      }
      const row = emptyCustomerImportRow(n);
      for (const [index, field] of fields) row[field] = line[index] ?? '';
      rows.push(row);
      cells.push(line);
    }
    return { rows, cells, headers, unknownColumns };
  }
}

/** A cell as the text the user sees: numbers lose Excel's float noise, formulas give their result, rich text is joined. */
function cellText(value: ExcelJS.CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('result' in value) return cellText(value.result as ExcelJS.CellValue);
  if ('text' in value) return String(value.text);
  return '';
}
