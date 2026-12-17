import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';

/** Errors of the Settings module (HU-CFG-01…05, 07). The ERP translates each `code` into Spanish (`core/api-error.ts`). */
export const settingsErrors = {
  // company
  nitLocked: () => new ConflictException({ code: 'NIT_LOCKED', message: 'The NIT cannot change once SIAT is in production' }),
  nitTaken: () => new ConflictException({ code: 'NIT_TAKEN', message: 'Another company already uses this NIT' }),
  logoRequired: () => new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach an image' }),
  logoTooLarge: () => new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: 'The file is too large' }),
  logoUnsupported: () => new UnsupportedMediaTypeException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Only JPG, PNG or WebP images are accepted' }),
  logoNotFound: () => new NotFoundException({ code: 'NOT_FOUND', message: 'The company has no logo' }),
  // branches
  branchNotFound: () => new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found' }),
  duplicateBranchShortCode: (shortCode: string) => new ConflictException({ code: 'DUPLICATE_BRANCH_SHORT_CODE', message: 'Another branch already uses this short code', details: { shortCode } }),
  duplicateBranchCode: (code: number) => new ConflictException({ code: 'DUPLICATE_BRANCH_CODE', message: 'Another branch already uses this SIN code', details: { code } }),
  branchHasOpenCash: () => new ConflictException({ code: 'BRANCH_HAS_OPEN_CASH', message: 'The branch has an open cash shift' }),
  headOfficeLocked: () => new ConflictException({ code: 'BRANCH_HEAD_OFFICE', message: 'The head office (code 0) cannot be deactivated' }),
  // users
  userNotFound: () => new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found' }),
  notPending: () => new ConflictException({ code: 'NOT_PENDING', message: 'The access request is not pending' }),
  notRejected: () => new ConflictException({ code: 'NOT_REJECTED', message: 'Only a rejected request can be removed' }),
  notApproved: () => new ConflictException({ code: 'REQUEST_NOT_APPROVED', message: 'The access request has not been approved yet' }),
  userDisabled: () => new ConflictException({ code: 'USER_DISABLED', message: 'The person is disabled: they cannot be approved' }),
  targetNotAdmin: () => new ConflictException({ code: 'TARGET_NOT_ADMIN', message: 'Only an active administrator can have a password: everyone else signs in with Google' }),
  cannotSetOwnPassword: () => new ConflictException({ code: 'CANNOT_SET_OWN_PASSWORD', message: 'Change your own password in "Mi cuenta"' }),
  notInactive: () => new ConflictException({ code: 'NOT_INACTIVE', message: 'Only a deactivated user can be reactivated' }),
  roleNotFound: () => new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found' }),
  scopeRequired: () => new BadRequestException({ code: 'BRANCH_REQUIRED', message: 'Choose at least one branch or all of them' }),
  lastAdmin: () => new ConflictException({ code: 'LAST_ADMIN', message: 'The company must keep at least one active administrator' }),
  cannotDeactivateSelf: () => new ConflictException({ code: 'CANNOT_DEACTIVATE_SELF', message: 'You cannot deactivate your own user' }),
  // roles
  roleInUse: () => new ConflictException({ code: 'ROLE_IN_USE', message: 'The role has users: reassign them first' }),
  systemRoleDelete: () => new ConflictException({ code: 'SYSTEM_ROLE_DELETE', message: 'A system role cannot be deleted' }),
  roleNameTaken: () => new ConflictException({ code: 'ROLE_NAME_TAKEN', message: 'Another role already has this name' }),
  permissionUnknown: (keys: string[]) => new BadRequestException({ code: 'PERMISSION_UNKNOWN', message: 'Unknown permission', details: { keys } }),
  // numbering
  sequenceUnknown: () => new NotFoundException({ code: 'SEQUENCE_NOT_FOUND', message: 'Unknown numbering series' }),
  sequenceBackwards: (last: number) => new ConflictException({ code: 'SEQUENCE_BACKWARDS', message: 'The next number must be greater than the last one used', details: { last } }),
  sequenceReadOnly: () => new ConflictException({ code: 'SEQUENCE_READ_ONLY', message: 'This series is numbered by SIAT or the books' }),
  sequencePrefixTaken: () => new ConflictException({ code: 'SEQUENCE_PREFIX_TAKEN', message: 'Another series of documents already uses this prefix' }),
  noPermission: () => new ForbiddenException({ code: 'NO_PERMISSION', message: 'You do not have permission to do this' }),
  sequenceInvalid: () => new BadRequestException({ code: 'SEQUENCE_INVALID', message: 'The prefix or the number of digits is not valid' }),
  // parameters
  settingInvalid: (key: string) => new BadRequestException({ code: 'SETTING_INVALID', message: 'The value is not valid for this setting', details: { key } }),
  settingNotSupported: (key: string) => new BadRequestException({ code: 'SETTING_NOT_SUPPORTED', message: 'This value is not available yet', details: { key } }),
  settingReadOnly: (key: string) => new BadRequestException({ code: 'SETTING_READONLY', message: 'This setting is managed in another screen', details: { key } }),
  settingUnknown: (key: string) => new BadRequestException({ code: 'SETTING_UNKNOWN', message: 'Unknown setting', details: { key } }),
  // integrations
  mailConfigInvalid: (issues: { field: string; rule: string }[]) => new BadRequestException({ code: 'MAIL_CONFIG_INVALID', message: 'The e-mail configuration is not valid', details: { issues } }),
  mailHostNotAllowed: () => new BadRequestException({ code: 'MAIL_HOST_NOT_ALLOWED', message: 'The mail server resolves to a private or local address', details: { field: 'smtpHost' } }),
  mailNotConfigured: () => new ConflictException({ code: 'MAIL_NOT_CONFIGURED', message: 'Save and enable the e-mail configuration before sending a test' }),
  mailTestPending: () => new ConflictException({ code: 'MAIL_TEST_PENDING', message: 'A test e-mail is still being sent' }),
  // backups
  backupRunning: () => new ConflictException({ code: 'BACKUP_RUNNING', message: 'A backup is already running' }),
  backupNotAvailable: () => new NotFoundException({ code: 'BACKUP_NOT_AVAILABLE', message: 'This backup is not available for download' }),
  backupStorageNotConfigured: () => new ConflictException({ code: 'BACKUP_STORAGE_NOT_CONFIGURED', message: 'The backup storage is not configured' }),
  postingModeNotSupported: (key: string) => new BadRequestException({ code: 'POSTING_MODE_NOT_SUPPORTED', message: 'This posting mode is not available yet', details: { key } }),
};

/** A Prisma error with this code (`P2002` unique, `P2003` foreign key): what a concurrent write loses to when the pre-checks passed. */
export const isPrismaError = (error: unknown, code: string): boolean => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code;
