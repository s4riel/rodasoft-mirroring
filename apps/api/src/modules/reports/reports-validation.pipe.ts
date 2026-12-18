import { BadRequestException, ValidationPipe, type ValidationError } from '@nestjs/common';

/** Strict validation of the query string of every report: unknown parameters are rejected. */
export const reportsQueryPipe = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: (errors: ValidationError[]) =>
    new BadRequestException({ code: 'INVALID_FILTER', message: 'Invalid filter', details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
});
