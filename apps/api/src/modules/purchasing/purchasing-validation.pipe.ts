import { BadRequestException, ParseUUIDPipe, ValidationError, ValidationPipe } from '@nestjs/common';
import { purchasingErrors } from './purchasing.errors';

/** The strict body and query validation of the purchasing endpoints, failing with the project's error shape. */
export const purchasingValidationPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({
      code: 'VALIDATION_FAILED',
      message: 'Invalid request',
      details: errors.map((e) => ({ field: e.property, constraints: e.constraints })),
    }),
});

/** A malformed id is simply a supplier that does not exist. */
export const supplierIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.supplierNotFound() });
export const supplierDocumentIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.documentNotFound() });
/** A malformed id is simply an order that does not exist. */
export const orderIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.orderNotFound() });
