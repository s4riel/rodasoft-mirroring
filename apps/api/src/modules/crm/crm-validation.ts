import { BadRequestException, NotFoundException, ParseUUIDPipe, ValidationPipe, type ValidationError } from '@nestjs/common';
import { crmErrors } from './crm.errors';

function strictValidationPipe(code: string, message: string): ValidationPipe {
  return new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: (errors: ValidationError[]) =>
      new BadRequestException({ code, message, details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
  });
}

export const crmFilterPipe = strictValidationPipe('INVALID_FILTER', 'Invalid filter');
export const crmBodyPipe = strictValidationPipe('VALIDATION_FAILED', 'Invalid request');

/** A malformed id is simply a record that does not exist. */
const uuidPipe = (notFound: () => Error) => new ParseUUIDPipe({ exceptionFactory: () => notFound() });
export const customerIdPipe = uuidPipe(crmErrors.customerNotFound);
export const opportunityIdPipe = uuidPipe(crmErrors.opportunityNotFound);
export const activityIdPipe = uuidPipe(crmErrors.activityNotFound);
export const segmentIdPipe = uuidPipe(crmErrors.segmentNotFound);
export const contactIdPipe = uuidPipe(crmErrors.contactNotFound);
export const fileIdPipe = uuidPipe(() => new NotFoundException({ code: 'CUSTOMER_DOCUMENT_NOT_FOUND', message: 'Document not found' }));

export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
/** An empty optional text is "none". */
export const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
export const DECIMAL = /^\d{1,12}(\.\d{1,2})?$/;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
