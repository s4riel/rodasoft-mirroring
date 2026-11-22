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
  invalidFilter: (field: string) => new BadRequestException({ code: 'INVALID_FILTER', message: 'Invalid filter', details: { field } }),
  validation: (details: { field: string; error: string }[]) =>
    new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details }),
};
