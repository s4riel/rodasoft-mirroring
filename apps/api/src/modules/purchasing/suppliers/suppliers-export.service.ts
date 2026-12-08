import { Injectable } from '@nestjs/common';
import { supplierTermLabel, type SupplierListQuery } from '@rodasoft/domain';
import ExcelJS from 'exceljs';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { supplierWhere } from './suppliers.service';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A cell that would start a formula in a spreadsheet is written as text (supplier names are free text). */
const safeText = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

const ORIGIN_LABEL = { DOMESTIC: 'Nacional', FOREIGN: 'Exterior' } as const;
const NIT_LABEL = { VERIFIED: 'Verificado', OBSERVED: 'Observado', NOT_APPLICABLE: 'Sin NIT (exterior)' } as const;
const STATUS_LABEL = { ACTIVE: 'Activo', INACTIVE: 'Inactivo' } as const;

/** The supplier list as an XLSX with the filters of the screen (HU-COM-07). Audited. */
@Injectable()
export class SuppliersExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async export(query: SupplierListQuery): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const rows = await this.prisma.tenant.supplier.findMany({
      where: supplierWhere(query),
      orderBy: { code: 'asc' },
      include: { _count: { select: { orders: { where: { status: { notIn: ['CANCELLED', 'REJECTED'] } } } } } },
    });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Proveedores');
    sheet.addRow(['Código', 'Proveedor', 'NIT', 'Estado del NIT', 'Origen', 'Moneda', 'Compras', 'Saldo por pagar', 'Condición', 'Estado']).font = { bold: true };
    for (const row of rows) {
      sheet.addRow([
        row.code,
        safeText(row.name),
        row.nit === null ? '' : safeText(row.nit),
        NIT_LABEL[row.nitStatus],
        ORIGIN_LABEL[row.origin],
        row.currency,
        row._count.orders,
        '0.00',
        supplierTermLabel({ days: row.paymentTermDays, advancePercent: row.advancePercent?.toFixed(2) ?? null }),
        STATUS_LABEL[row.status],
      ]);
    }
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    await this.audit.log({ action: 'purchasing.supplier.export', entity: 'Supplier', after: { rows: rows.length, filters: query } });
    return { filename: 'proveedores.xlsx', contentType: XLSX_TYPE, content };
  }
}
