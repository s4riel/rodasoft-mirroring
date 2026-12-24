import { BadRequestException, ConflictException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { DocumentErrorKind, WebPaymentStatus } from '@rodasoft/domain';

/** Errors of the online store orders. The web and the ERP translate each `code` into Spanish. */
export const webOrderErrors = {
  /** The same answer for an unknown code and a wrong token, so nothing is revealed. */
  notFound: () => new NotFoundException({ code: 'ORDER_NOT_FOUND', message: 'Order not found' }),
  idempotencyKeyRequired: () => new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'The Idempotency-Key header is required' }),
  idempotencyKeyReused: () => new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'This Idempotency-Key was used for another order' }),
  notForSale: (productIds: string[]) =>
    new ConflictException({ code: 'PRODUCT_NOT_FOR_SALE', message: 'A product of the cart is not for sale', details: { productIds } }),
  insufficientStock: (productIds: string[]) =>
    new ConflictException({ code: 'INSUFFICIENT_STOCK', message: 'Not enough stock for the order', details: { productIds } }),
  priceChanged: (total: string) => new ConflictException({ code: 'PRICE_CHANGED', message: 'The total changed', details: { total } }),
  paymentNotConfigured: () => new ConflictException({ code: 'PAYMENT_NOT_CONFIGURED', message: 'This payment method is not available' }),
  invalidPickup: () => new BadRequestException({ code: 'PICKUP_POINT_UNAVAILABLE', message: 'This pickup point is not available' }),
  invalidZone: () => new BadRequestException({ code: 'SHIPPING_ZONE_UNAVAILABLE', message: 'This shipping zone is not available' }),
  addressRequired: () => new BadRequestException({ code: 'DELIVERY_ADDRESS_REQUIRED', message: 'A delivery needs an address' }),
  invalidBillingDocument: (reason: DocumentErrorKind) =>
    new BadRequestException({ code: 'INVALID_BILLING_DOCUMENT', message: 'The billing document is not valid', details: { reason } }),
  tooManyUnpaid: () => new ConflictException({ code: 'TOO_MANY_UNPAID_ORDERS', message: 'There are too many unpaid orders for this buyer' }),
  proofNotAccepted: (status: WebPaymentStatus) =>
    new ConflictException({ code: 'PROOF_NOT_ACCEPTED', message: 'This order takes no receipt now', details: { paymentStatus: status } }),
  tooManyProofs: () => new ConflictException({ code: 'TOO_MANY_UPLOADS', message: 'Too many receipts were uploaded for this order' }),
  fileRequired: () => new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details: [{ field: 'file', code: 'FILE_REQUIRED' }] }),
  fileTooLarge: () => new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: 'The file is larger than the limit' }),
  fileType: () => new UnsupportedMediaTypeException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'The file type is not accepted' }),
  fileNotFound: () => new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' }),
  paymentTransition: (from: WebPaymentStatus) =>
    new ConflictException({ code: 'PAYMENT_STATE', message: 'The payment is not waiting for this action', details: { paymentStatus: from } }),
  paymentDataMissing: (fields: string[]) =>
    new BadRequestException({ code: 'PAYMENT_DATA_MISSING', message: 'Fill in the data of the method before enabling it', details: { fields } }),
  nothingToTransfer: () => new ConflictException({ code: 'NOTHING_TO_TRANSFER', message: 'There is nothing left to transfer for this order' }),
  noStockFound: () => new ConflictException({ code: 'NO_STOCK_FOUND', message: 'No free stock was found for the missing units' }),
  zoneNotFound: () => new NotFoundException({ code: 'SHIPPING_ZONE_NOT_FOUND', message: 'Shipping zone not found' }),
  zoneDuplicated: () => new ConflictException({ code: 'SHIPPING_ZONE_DUPLICATED', message: 'A zone with this name already exists' }),
  branchNotFound: () => new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found' }),
};
