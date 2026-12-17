import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

/** Errors of "Mi cuenta" (HU-BC-11, 12). The ERP translates each `code` into Spanish (`core/api-error.ts`). */
export const accountErrors = {
  invalidCurrentPassword: () => new BadRequestException({ code: 'INVALID_CURRENT_PASSWORD', message: 'The current password is not correct' }),
  currentPasswordRequired: () => new BadRequestException({ code: 'INVALID_CURRENT_PASSWORD', message: 'Enter your current password' }),
  sessionNotFound: () => new NotFoundException({ code: 'SESSION_NOT_FOUND', message: 'The session no longer exists' }),
  cannotRevokeCurrent: () => new ConflictException({ code: 'CANNOT_REVOKE_CURRENT', message: 'Use "Cerrar sesión" to end this session' }),
};
