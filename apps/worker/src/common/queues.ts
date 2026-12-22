/** BullMQ queues. One queue per job type, to scale and retry separately. */
export const QUEUE = {
  mail: 'mail',
  siat: 'siat',
  accounting: 'accounting',
  inventory: 'inventory',
  backups: 'backups',
} as const;

export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];

/** Which queue each outbox event type goes to (see OutboxType in apps/api). */
export const OUTBOX_ROUTES: Record<string, QueueName> = {
  'invoice.issue': QUEUE.siat,
  'credit-note.issue': QUEUE.siat,
  'invoice.email': QUEUE.mail,
  // HU-FAC-08: no consumer yet; accounting just logs them
  'invoicing.nit-exception.requested': QUEUE.accounting,
  'invoicing.nit-exception.decided': QUEUE.accounting,
  'sale.completed': QUEUE.accounting,
  'sale.receipt-email': QUEUE.mail,
  'sales.quote-email': QUEUE.mail,
  // no consumer yet; the sale of a dispatched order is booked by its own `sale.completed` event (HU-VEN-20)
  'sales.order.created': QUEUE.accounting,
  'sales.order.cancelled': QUEUE.accounting,
  'sales.order.dispatched': QUEUE.accounting,
  'sales.cash-shift.opened': QUEUE.accounting,
  'sales.cash-shift.float-mismatch': QUEUE.accounting,
  // HU-VEN-22 and 23: no consumer yet either; Accounting reviews differences and Management approves expenses in HU-VEN-24 and 29
  'sales.cash-shift.closed': QUEUE.accounting,
  'sales.cash-shift.difference': QUEUE.accounting,
  // HU-VEN-24 and 26: no consumer yet; accounting just logs them
  'sales.cash-shift.reviewed': QUEUE.accounting,
  'sales.price.changed': QUEUE.accounting,
  // HU-VEN-27: one event per bulk update, not one per product; no consumer yet
  'sales.prices.bulk-changed': QUEUE.accounting,
  'sales.cash-movement.created': QUEUE.accounting,
  'sales.cash-expense.requested': QUEUE.accounting,
  'sales.cash-expense.decided': QUEUE.accounting,
  // no consumer yet: the approvals inbox (HU-VEN-29) reads the approval_requests table, it consumes no event
  'sales.cancellation.requested': QUEUE.accounting,
  'sales.cancellation.withdrawn': QUEUE.accounting,
  'sales.cancellation.approved': QUEUE.accounting,
  'sales.cancellation.rejected': QUEUE.accounting,
  // the credit note of a return is issued by its own `credit-note.issue` event (HU-FAC-12); accounting just logs these
  'sales.return.requested': QUEUE.accounting,
  'sales.return.completed': QUEUE.accounting,
  'sales.return.rejected': QUEUE.accounting,
  'entry.generate': QUEUE.accounting,
  'inventory.product-created': QUEUE.inventory,
  'inventory.product-updated': QUEUE.inventory,
  'inventory.product-status-changed': QUEUE.inventory,
  'inventory.stock.changed': QUEUE.inventory,
  'inventory.warehouse.changed': QUEUE.inventory,
  'store.product.visibility-changed': QUEUE.inventory,
  'inventory.transfer.sent': QUEUE.inventory,
  'inventory.transfer.cancelled': QUEUE.inventory,
  'inventory.transfer.received_partial': QUEUE.inventory,
  'inventory.transfer.received': QUEUE.inventory,
  'inventory.adjustment.pending': QUEUE.inventory,
  // HU-CRM-10: a reminder of a due activity, only for companies whose `crm.reminderChannels` has EMAIL (decision #65)
  'crm.activity.reminder': QUEUE.mail,
  'tax.reminder': QUEUE.mail,
  // HU-COM-12: the order PDF travels in the payload; the worker only delivers it
  'purchase-order.email': QUEUE.mail,
  // HU-CFG-05: the "send a test e-mail" button of Settings › Integraciones; the worker writes the result into mail_settings
  'settings.mail-test': QUEUE.mail,
  // HU-WEB-15: a message of the website's contact form, mailed to the company
  'store.contact-message': QUEUE.mail,
  // HU-CFG-07: the "Respaldar ahora" button of Settings › Datos; the payload carries the id of the `backups` row the API created
  'settings.backup-run': QUEUE.backups,
  // HU-COM: no consumer yet; accounting just logs them until the HU-CON epic generates the entries
  'goods-receipt.confirmed': QUEUE.accounting,
  'purchase-invoice.registered': QUEUE.accounting,
  'supplier-payment.paid': QUEUE.accounting,
  // HU-CON-03, 15: collections and store-credit refunds become entries; HU-CON-14: the statement PDF travels in the payload
  'collection.registered': QUEUE.accounting,
  'collection.cancelled': QUEUE.accounting,
  'store-credit.refunded': QUEUE.accounting,
  'store-credit.refund-cancelled': QUEUE.accounting,
  // HU-CON-16: bank movements become entries
  'bank-movement.registered': QUEUE.accounting,
  'bank-movement.cancelled': QUEUE.accounting,
  // HU-CON-29, 30: fixed assets, the monthly depreciation and the disposals become entries
  'fixed-asset.registered': QUEUE.accounting,
  'fixed-asset.disposed': QUEUE.accounting,
  'depreciation-run.posted': QUEUE.accounting,
  'depreciation-run.cancelled': QUEUE.accounting,
  'tax-return.filed': QUEUE.accounting,
  'tax-return.reopened': QUEUE.accounting,
  'tax-return.paid': QUEUE.accounting,
  'iue.provisioned': QUEUE.accounting,
  'customer-statement.email': QUEUE.mail,
  'import-file.confirmed': QUEUE.accounting,
  // online store orders: no consumer yet (Sales sees them on the Home and in the inbox); accounting just logs them
  'store.order.created': QUEUE.accounting,
  'store.order.proof-submitted': QUEUE.accounting,
  'store.order.payment-confirmed': QUEUE.accounting,
  'store.order.payment-rejected': QUEUE.accounting,
  'store.order.expired': QUEUE.accounting,
};

export const DEFAULT_JOB_OPTS = {
  attempts: 8,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: { age: 7 * 86_400, count: 5_000 },
  removeOnFail: { age: 30 * 86_400 },
};

/** Event types whose job must not be retried: the person who clicked sees the first result and sends another test if they want. */
const SINGLE_ATTEMPT = new Set(['settings.mail-test', 'settings.backup-run']);

/** BullMQ options of the job of an outbox event. */
export const jobOptionsFor = (type: string) => ({ ...DEFAULT_JOB_OPTS, ...(SINGLE_ATTEMPT.has(type) ? { attempts: 1 } : {}) });
