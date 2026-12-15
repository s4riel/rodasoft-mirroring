import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Errors of the purchasing module (HU-COM-01, 02, 07, 08, 09, 10). The ERP translates each `code` into Spanish. */
export const purchasingErrors = {
  // suppliers
  supplierNotFound: () => new NotFoundException({ code: 'SUPPLIER_NOT_FOUND', message: 'Supplier not found' }),
  supplierNitRequired: () => new BadRequestException({ code: 'SUPPLIER_NIT_REQUIRED', message: 'A domestic supplier needs a NIT' }),
  supplierNitInvalid: () => new BadRequestException({ code: 'SUPPLIER_NIT_INVALID', message: 'The NIT does not have a valid format' }),
  supplierNitDuplicate: () => new ConflictException({ code: 'SUPPLIER_NIT_DUPLICATE', message: 'Another supplier already has this NIT' }),
  supplierNitNotApplicable: () =>
    new ConflictException({ code: 'SUPPLIER_NIT_NOT_APPLICABLE', message: 'A foreign supplier has no NIT to verify' }),
  supplierHasPurchases: () =>
    new ConflictException({ code: 'SUPPLIER_HAS_PURCHASES', message: 'A supplier with purchases cannot be deleted or change its origin: deactivate it instead' }),
  supplierInactive: () => new ConflictException({ code: 'SUPPLIER_INACTIVE', message: 'The supplier is inactive' }),
  countryNotFound: () => new NotFoundException({ code: 'COUNTRY_NOT_FOUND', message: 'Country not found' }),
  documentNotFound: () => new NotFoundException({ code: 'SUPPLIER_DOCUMENT_NOT_FOUND', message: 'Document not found' }),
  siatUnavailable: () => new ServiceUnavailableException({ code: 'SIAT_UNAVAILABLE', message: 'The SIAT does not answer right now' }),

  // purchase orders
  orderNotFound: () => new NotFoundException({ code: 'PURCHASE_ORDER_NOT_FOUND', message: 'Purchase order not found' }),
  orderEmpty: () => new BadRequestException({ code: 'PURCHASE_ORDER_EMPTY', message: 'The order needs at least one product' }),
  orderNotEditable: (status: string) =>
    new ConflictException({ code: 'PURCHASE_ORDER_NOT_EDITABLE', message: 'Only a draft order can be edited', details: { status } }),
  orderModified: () => new ConflictException({ code: 'PURCHASE_ORDER_MODIFIED', message: 'The order changed since it was read' }),
  invalidTransition: (status: string) =>
    new ConflictException({ code: 'INVALID_TRANSITION', message: 'The order cannot do that in its current status', details: { status } }),
  branchNotAllowed: () => new ForbiddenException({ code: 'BRANCH_NOT_ALLOWED', message: 'You do not operate this branch' }),
  branchNotFound: () => new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found' }),
  warehouseMissing: () =>
    new ConflictException({ code: 'PURCHASE_WAREHOUSE_NOT_FOUND', message: 'The branch has no active main warehouse to receive the order' }),
  productNotFound: () => new NotFoundException({ code: 'PRODUCT_NOT_FOUND', message: 'Product not found' }),
  productInactive: (productId: string) =>
    new ConflictException({ code: 'PRODUCT_INACTIVE', message: 'The product is inactive', details: { productId } }),
  duplicateProduct: (productId: string) =>
    new BadRequestException({ code: 'PURCHASE_ORDER_DUPLICATE_PRODUCT', message: 'A product appears twice in the order', details: { productId } }),
  totalTooLarge: () => new BadRequestException({ code: 'PURCHASE_ORDER_TOTAL_TOO_LARGE', message: 'The total of the order is too large' }),
  expectedAtInvalid: () => new BadRequestException({ code: 'PURCHASE_ORDER_DATE_INVALID', message: 'The expected delivery is not a valid day' }),
  expectedAtInPast: () => new BadRequestException({ code: 'PURCHASE_ORDER_DATE_IN_PAST', message: 'The expected delivery cannot be in the past' }),
  orderCommentRequired: () =>
    new BadRequestException({ code: 'PURCHASE_ORDER_COMMENT_REQUIRED', message: 'A comment is required to query or reject an order' }),
  orderEmailRequired: () =>
    new BadRequestException({ code: 'PURCHASE_ORDER_EMAIL_REQUIRED', message: 'Sending by e-mail needs the supplier e-mail' }),
  orderEmailInvalid: () => new BadRequestException({ code: 'PURCHASE_ORDER_EMAIL_INVALID', message: 'The e-mail is not valid' }),
  // goods receipts
  receiptNotFound: () => new NotFoundException({ code: 'GOODS_RECEIPT_NOT_FOUND', message: 'Goods receipt not found' }),
  receiptOrderNotReceivable: (status: string) =>
    new ConflictException({ code: 'GOODS_RECEIPT_ORDER_NOT_RECEIVABLE', message: 'The order has not been sent to the supplier or cannot receive goods', details: { status } }),
  receiptEmpty: () => new BadRequestException({ code: 'GOODS_RECEIPT_EMPTY', message: 'The receipt needs at least one piece' }),
  receiptExcess: () =>
    new ConflictException({ code: 'GOODS_RECEIPT_EXCESS', message: 'A line received more pieces than were pending on the order' }),
  receiptPartialNotAllowed: () =>
    new ConflictException({ code: 'GOODS_RECEIPT_PARTIAL_NOT_ALLOWED', message: 'The company does not allow receiving fewer pieces than ordered' }),
  receiptLineInvalid: () =>
    new BadRequestException({ code: 'GOODS_RECEIPT_LINE_INVALID', message: 'A line is not on the order or appears twice' }),
  // purchase invoices
  invoiceNotFound: () => new NotFoundException({ code: 'PURCHASE_INVOICE_NOT_FOUND', message: 'Purchase invoice not found' }),
  withholdingKindRequired: () => new BadRequestException({ code: 'WITHHOLDING_KIND_REQUIRED', message: 'Say whether the purchase without invoice is of goods or services' }),
  noInvoiceCurrency: () => new BadRequestException({ code: 'NO_INVOICE_CURRENCY', message: 'A purchase without invoice is registered in bolivianos' }),
  invoiceDuplicate: () =>
    new ConflictException({ code: 'PURCHASE_INVOICE_DUPLICATE', message: 'The supplier already has an invoice with this number and authorization code' }),
  invoiceLinkMismatch: () =>
    new ConflictException({ code: 'PURCHASE_INVOICE_LINK_MISMATCH', message: 'The receipt does not belong to the order, or the order to the supplier' }),
  invoiceNotEditable: (status: string) =>
    new ConflictException({ code: 'PURCHASE_INVOICE_NOT_EDITABLE', message: 'Only a draft invoice can be edited', details: { status } }),
  invoiceModified: () => new ConflictException({ code: 'PURCHASE_INVOICE_MODIFIED', message: 'The invoice changed since it was read' }),
  invoiceNotObserved: (status: string) =>
    new ConflictException({ code: 'PURCHASE_INVOICE_NOT_OBSERVED', message: 'Only an observed invoice has a NIT to fix', details: { status } }),
  invoiceTotalTooLarge: () => new BadRequestException({ code: 'PURCHASE_INVOICE_TOTAL_TOO_LARGE', message: 'The total of the invoice is too large' }),
  invoiceDateInvalid: () => new BadRequestException({ code: 'PURCHASE_INVOICE_DATE_INVALID', message: 'The invoice date is not a valid day' }),
  // supplier payments
  paymentNotFound: () => new NotFoundException({ code: 'SUPPLIER_PAYMENT_NOT_FOUND', message: 'Supplier payment not found' }),
  paymentAccountNotFound: () => new NotFoundException({ code: 'PAYMENT_ACCOUNT_NOT_FOUND', message: 'Payment account not found' }),
  paymentAccountInactive: () => new ConflictException({ code: 'PAYMENT_ACCOUNT_INACTIVE', message: 'The payment account is inactive' }),
  paymentCurrencyMismatch: () =>
    new ConflictException({ code: 'SUPPLIER_PAYMENT_CURRENCY_MISMATCH', message: 'A payment pays documents of one currency, from an account of that currency' }),
  paymentExceedsBalance: () =>
    new ConflictException({ code: 'SUPPLIER_PAYMENT_EXCEEDS_BALANCE', message: 'An amount is above what is still owed on the invoice' }),
  paymentPartialNotAllowed: () =>
    new ConflictException({ code: 'SUPPLIER_PAYMENT_PARTIAL_NOT_ALLOWED', message: 'The company does not allow paying less than the whole balance of an invoice' }),
  paymentInvoiceNotPayable: () =>
    new ConflictException({ code: 'SUPPLIER_PAYMENT_INVOICE_NOT_PAYABLE', message: 'An invoice is not of the supplier or is not registered' }),
  paymentNotPending: (status: string) =>
    new ConflictException({ code: 'INVALID_TRANSITION', message: 'The payment cannot do that in its current status', details: { status } }),
  paymentModified: () => new ConflictException({ code: 'SUPPLIER_PAYMENT_MODIFIED', message: 'The payment changed since it was read' }),
  paymentDateInvalid: () => new BadRequestException({ code: 'SUPPLIER_PAYMENT_DATE_INVALID', message: 'The payment date is not a valid day' }),
  // import files
  importNotFound: () => new NotFoundException({ code: 'IMPORT_FILE_NOT_FOUND', message: 'Import file not found' }),
  importModified: () => new ConflictException({ code: 'IMPORT_FILE_MODIFIED', message: 'The import file changed since it was read' }),
  importHasReceipts: () => new ConflictException({ code: 'IMPORT_FILE_HAS_RECEIPTS', message: 'A file with receipts cannot be cancelled' }),
  importNotReceived: () =>
    new ConflictException({ code: 'IMPORT_FILE_NOT_RECEIVED', message: 'The file is not received yet: every piece must arrive, or at least one receipt must exist to apportion only the received ones' }),
  importNotEditable: (status: string) =>
    new ConflictException({ code: 'IMPORT_FILE_NOT_EDITABLE', message: 'A closed or cancelled file cannot change', details: { status } }),
  importDuiRequired: () => new BadRequestException({ code: 'IMPORT_FILE_DUI_REQUIRED', message: 'The DUI is required' }),
  importCustomsAgentRequired: () => new BadRequestException({ code: 'IMPORT_FILE_CUSTOMS_AGENT_REQUIRED', message: 'The customs agent is required' }),
  importRateRequired: () => new BadRequestException({ code: 'IMPORT_FILE_RATE_REQUIRED', message: 'The exchange rate is required and above zero' }),
  importCostInvalid: (details: unknown) => new BadRequestException({ code: 'IMPORT_COST_INVALID', message: 'A cost is not valid', details }),
  importWeightMissing: () => new ConflictException({ code: 'IMPORT_FILE_WEIGHT_MISSING', message: 'Apportioning by weight needs the weight of every product in scope' }),
  importNothingToApportion: () => new ConflictException({ code: 'IMPORT_FILE_NOTHING_TO_APPORTION', message: 'There is nothing to apportion the expenses to' }),
  invalidFilter: (field: string) => new BadRequestException({ code: 'INVALID_FILTER', message: 'Invalid filter', details: { field } }),
  validation: (details: { field: string; error: string }[]) =>
    new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details }),
};
