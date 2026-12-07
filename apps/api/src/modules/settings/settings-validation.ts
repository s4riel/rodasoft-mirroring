import { BadRequestException, NotFoundException, ParseUUIDPipe, ValidationPipe, type ValidationError } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { settingsErrors } from './settings.errors';

/** Strict body validation: unknown fields are refused, errors come back as `VALIDATION_FAILED`. */
export const settingsBodyPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
});

/** A malformed id is simply a record that does not exist. */
const uuidPipe = (notFound: () => Error) => new ParseUUIDPipe({ exceptionFactory: () => notFound() });
export const branchIdPipe = uuidPipe(settingsErrors.branchNotFound);
export const membershipIdPipe = uuidPipe(settingsErrors.userNotFound);
export const roleIdPipe = uuidPipe(settingsErrors.roleNotFound);
export const notFoundPipe = uuidPipe(() => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' }));

export const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export const blankToNull = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || null : value);
export const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

/** A unique constraint broken by a concurrent write (Prisma `P2002`). */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
