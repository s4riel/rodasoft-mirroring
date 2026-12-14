import { Injectable } from '@nestjs/common';
import { ENTRY_SOURCE_ROUTES, type EntrySource } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';

export interface SourceRef {
  type: string;
  id: string;
}

export const sourceKey = (ref: SourceRef): string => `${ref.type}:${ref.id}`;

/** The document an automatic entry (or a waiting event) came from: its number and the ERP route that opens it. */
@Injectable()
export class EntrySourcesService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(refs: readonly SourceRef[]): Promise<Map<string, EntrySource>> {
    const result = new Map<string, EntrySource>();
    const idsOf = (type: string): string[] => [...new Set(refs.filter((ref) => ref.type === type).map((ref) => ref.id))];
    const t = this.prisma.tenant;
    const numbers = new Map<string, string | null>();
    const take = (type: string, rows: readonly { id: string; label: string }[]) => rows.forEach((row) => numbers.set(`${type}:${row.id}`, row.label));

    const [sales, returns, shifts, movements, receipts, invoices, payments, files, collections, refunds, bankMovements, assets, runs, taxReturns] = await Promise.all([
      idsOf('SALE').length ? t.sale.findMany({ where: { id: { in: idsOf('SALE') } }, select: { id: true, number: true } }) : [],
      idsOf('SALE_RETURN').length ? t.saleReturn.findMany({ where: { id: { in: idsOf('SALE_RETURN') } }, select: { id: true, number: true } }) : [],
      idsOf('CASH_SHIFT').length ? t.cashShift.findMany({ where: { id: { in: idsOf('CASH_SHIFT') } }, select: { id: true, number: true } }) : [],
      idsOf('CASH_MOVEMENT').length ? t.cashMovement.findMany({ where: { id: { in: idsOf('CASH_MOVEMENT') } }, select: { id: true, shift: { select: { number: true } } } }) : [],
      idsOf('GOODS_RECEIPT').length ? t.goodsReceipt.findMany({ where: { id: { in: idsOf('GOODS_RECEIPT') } }, select: { id: true, number: true } }) : [],
      idsOf('PURCHASE_INVOICE').length ? t.purchaseInvoice.findMany({ where: { id: { in: idsOf('PURCHASE_INVOICE') } }, select: { id: true, invoiceNumber: true } }) : [],
      idsOf('SUPPLIER_PAYMENT').length ? t.supplierPayment.findMany({ where: { id: { in: idsOf('SUPPLIER_PAYMENT') } }, select: { id: true, number: true } }) : [],
      idsOf('IMPORT_FILE').length ? t.importFile.findMany({ where: { id: { in: idsOf('IMPORT_FILE') } }, select: { id: true, number: true } }) : [],
      idsOf('COLLECTION').length ? t.collection.findMany({ where: { id: { in: idsOf('COLLECTION') } }, select: { id: true, number: true } }) : [],
      idsOf('STORE_CREDIT_REFUND').length ? t.storeCreditRefund.findMany({ where: { id: { in: idsOf('STORE_CREDIT_REFUND') } }, select: { id: true, number: true, customerId: true } }) : [],
      idsOf('BANK_MOVEMENT').length ? t.bankMovement.findMany({ where: { id: { in: idsOf('BANK_MOVEMENT') } }, select: { id: true, number: true } }) : [],
      idsOf('FIXED_ASSET').length ? t.fixedAsset.findMany({ where: { id: { in: idsOf('FIXED_ASSET') } }, select: { id: true, number: true } }) : [],
      idsOf('DEPRECIATION_RUN').length ? t.depreciationRun.findMany({ where: { id: { in: idsOf('DEPRECIATION_RUN') } }, select: { id: true, period: true } }) : [],
      idsOf('TAX_RETURN').length ? t.taxReturn.findMany({ where: { id: { in: idsOf('TAX_RETURN') } }, select: { id: true, form: true, period: true } }) : [],
    ]);
    take('SALE', sales.map((row) => ({ id: row.id, label: row.number })));
    take('SALE_RETURN', returns.map((row) => ({ id: row.id, label: row.number })));
    take('CASH_SHIFT', shifts.map((row) => ({ id: row.id, label: row.number })));
    take('CASH_MOVEMENT', movements.map((row) => ({ id: row.id, label: row.shift.number })));
    take('GOODS_RECEIPT', receipts.map((row) => ({ id: row.id, label: row.number })));
    take('PURCHASE_INVOICE', invoices.map((row) => ({ id: row.id, label: row.invoiceNumber })));
    take('SUPPLIER_PAYMENT', payments.map((row) => ({ id: row.id, label: row.number })));
    take('IMPORT_FILE', files.map((row) => ({ id: row.id, label: row.number })));
    take('COLLECTION', collections.map((row) => ({ id: row.id, label: row.number })));
    take('STORE_CREDIT_REFUND', refunds.map((row) => ({ id: row.id, label: row.number })));
    take('BANK_MOVEMENT', bankMovements.map((row) => ({ id: row.id, label: row.number })));
    take('FIXED_ASSET', assets.map((row) => ({ id: row.id, label: row.number })));
    take('DEPRECIATION_RUN', runs.map((row) => ({ id: row.id, label: row.period })));
    take('TAX_RETURN', taxReturns.map((row) => ({ id: row.id, label: `${row.form} ${row.period}` })));
    // a store credit refund has no page of its own: its source opens the statement of the customer
    const refundCustomer = new Map(refunds.map((row) => [row.id, row.customerId]));

    for (const ref of refs) {
      const key = sourceKey(ref);
      const route = ENTRY_SOURCE_ROUTES[ref.type];
      const target = ref.type === 'STORE_CREDIT_REFUND' ? (refundCustomer.get(ref.id) ?? ref.id) : ref.id;
      result.set(key, { type: ref.type, id: ref.id, number: numbers.get(key) ?? null, route: route && numbers.has(key) ? route.replace(':id', target) : null });
    }
    return result;
  }
}
