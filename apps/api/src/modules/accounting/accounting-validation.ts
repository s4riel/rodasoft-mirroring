import { BadRequestException, NotFoundException, ParseUUIDPipe, ValidationPipe, type ValidationError } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { accountingErrors } from './accounting.errors';

function strictValidationPipe(code: string, message: string): ValidationPipe {
  return new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: (errors: ValidationError[]) =>
      new BadRequestException({ code, message, details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
  });
}

export const accountingFilterPipe = strictValidationPipe('INVALID_FILTER', 'Invalid filter');
export const accountingBodyPipe = strictValidationPipe('VALIDATION_FAILED', 'Invalid request');

/** A malformed id is simply a record that does not exist. */
const uuidPipe = (notFound: () => Error) => new ParseUUIDPipe({ exceptionFactory: () => notFound() });
export const accountIdPipe = uuidPipe(accountingErrors.accountNotFound);
export const fiscalYearIdPipe = uuidPipe(accountingErrors.fiscalYearNotFound);
export const costCenterIdPipe = uuidPipe(accountingErrors.costCenterNotFound);
export const entryIdPipe = uuidPipe(accountingErrors.entryNotFound);
export const attachmentIdPipe = uuidPipe(accountingErrors.attachmentNotFound);
export const pendingPostingIdPipe = uuidPipe(accountingErrors.pendingPostingNotFound);
export const fileNotFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });

export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
/** `true`/`false` in a query string. */
export const toBoolean = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day. */
export function isRealDay(day: string): boolean {
  return ISO_DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
}

/** A unique constraint broken by a concurrent create (Prisma `P2002`). */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export const dayOf = (date: Date): string => date.toISOString().slice(0, 10);
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** A cell that would start a formula in a spreadsheet is written as text. */
export const safeText = (value: string): string => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
