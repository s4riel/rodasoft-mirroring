import { BadRequestException, ConflictException, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { EntryLineError } from '@rodasoft/domain';

/** Errors of the accounting module (HU-CON-01, 07, 08, 09). The ERP translates each `code` into Spanish. */
export const accountingErrors = {
  // accounts
  accountNotFound: () => new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: 'Account not found' }),
  accountParentNotFound: () => new NotFoundException({ code: 'ACCOUNT_PARENT_NOT_FOUND', message: 'The parent account does not exist' }),
  accountCodeInvalid: (mask: string) =>
    new BadRequestException({ code: 'ACCOUNT_CODE_INVALID', message: 'The code does not follow the mask of the chart or the code of its parent', details: { mask } }),
  accountLevelExceeded: (max: number) =>
    new BadRequestException({ code: 'ACCOUNT_LEVEL_EXCEEDED', message: 'The chart does not have that many levels', details: { max } }),
  accountTypeMismatch: () => new BadRequestException({ code: 'ACCOUNT_TYPE_MISMATCH', message: 'The type must be the one of its parent account' }),
  accountCodeTaken: (code: string) => new ConflictException({ code: 'ACCOUNT_CODE_TAKEN', message: 'Another account already uses this code', details: { code } }),
  accountHasMovements: () => new ConflictException({ code: 'ACCOUNT_HAS_MOVEMENTS', message: 'The account has entries: it can only be deactivated' }),
  accountHasChildren: () => new ConflictException({ code: 'ACCOUNT_HAS_CHILDREN', message: 'The account has sub-accounts' }),
  accountHasActiveChildren: () => new ConflictException({ code: 'ACCOUNT_HAS_ACTIVE_CHILDREN', message: 'Deactivate its sub-accounts first' }),
  accountParentInactive: () => new ConflictException({ code: 'ACCOUNT_PARENT_INACTIVE', message: 'The parent account is inactive' }),
  accountInUseByMapping: (roles: string[]) =>
    new ConflictException({ code: 'ACCOUNT_IN_USE_BY_MAPPING', message: 'The account is used in the accounting setup', details: { roles } }),
  staleUpdate: () => new ConflictException({ code: 'STALE_UPDATE', message: 'The record changed since it was read' }),
  expectedVersionRequired: () =>
    new BadRequestException({ code: 'EXPECTED_UPDATED_AT_REQUIRED', message: 'Send the updatedAt of the record you read: an edit without it could overwrite someone else' }),
  // import / export
  chartImportLocked: () =>
    new ConflictException({ code: 'CHART_IMPORT_LOCKED', message: 'The chart cannot be replaced once the company has posted entries' }),
  fileRequired: () => new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file' }),
  importTooManyRows: (max: number) => new BadRequestException({ code: 'IMPORT_TOO_MANY_ROWS', message: 'The file has too many rows', details: { max } }),
  importEmpty: () => new BadRequestException({ code: 'IMPORT_EMPTY', message: 'The file has no accounts' }),
  // fiscal years
  fiscalYearExists: (year: number) => new ConflictException({ code: 'FISCAL_YEAR_EXISTS', message: 'The fiscal year already exists', details: { year } }),
  fiscalYearNotConsecutive: (expected: number) =>
    new ConflictException({ code: 'FISCAL_YEAR_NOT_CONSECUTIVE', message: 'Fiscal years must be consecutive', details: { expected } }),
  fiscalYearNotFound: () => new NotFoundException({ code: 'FISCAL_YEAR_NOT_FOUND', message: 'Fiscal year not found' }),
  fiscalYearInvalid: () => new BadRequestException({ code: 'FISCAL_YEAR_INVALID', message: 'The year is not valid' }),
  // setup
  mappingRoleUnknown: (role: string) => new BadRequestException({ code: 'MAPPING_ROLE_UNKNOWN', message: 'Unknown posting role', details: { role } }),
  mappingAccountNotPostable: () =>
    new BadRequestException({ code: 'MAPPING_ACCOUNT_NOT_POSTABLE', message: 'The account must be an active account that accepts entries' }),
  costCenterNotFound: () => new NotFoundException({ code: 'COST_CENTER_NOT_FOUND', message: 'Cost center not found' }),
  costCenterCodeTaken: () => new ConflictException({ code: 'COST_CENTER_CODE_TAKEN', message: 'Another cost center already uses this code' }),
  costCenterBranchTaken: () => new ConflictException({ code: 'COST_CENTER_BRANCH_TAKEN', message: 'The branch already has a cost center' }),
  costCenterLinkedToBranch: () =>
    new ConflictException({ code: 'COST_CENTER_LINKED_TO_BRANCH', message: 'The cost center of a branch cannot be deleted, only deactivated' }),
  costCenterInUse: () => new ConflictException({ code: 'COST_CENTER_IN_USE', message: 'The cost center has entries: it can only be deactivated' }),
  branchNotFound: () => new NotFoundException({ code: 'BRANCH_NOT_FOUND', message: 'Branch not found' }),
  exchangeRateInvalid: () => new BadRequestException({ code: 'EXCHANGE_RATE_INVALID', message: 'The rate must be greater than zero' }),
  exchangeRateDateInvalid: () => new BadRequestException({ code: 'EXCHANGE_RATE_DATE_INVALID', message: 'The date is not a valid day' }),
  // vouchers (HU-CON-10, 11, 12)
  entryNotFound: () => new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Journal entry not found' }),
  entryNotEditable: () => new ConflictException({ code: 'ENTRY_NOT_EDITABLE', message: 'A posted entry cannot be edited: reverse it instead' }),
  entryNotDraft: () => new ConflictException({ code: 'ENTRY_NOT_DRAFT', message: 'Only a draft entry allows this' }),
  entryNotPosted: () => new ConflictException({ code: 'ENTRY_NOT_POSTED', message: 'Only a posted entry can be reversed' }),
  entryAlreadyReversed: () => new ConflictException({ code: 'ENTRY_ALREADY_REVERSED', message: 'The entry was already reversed' }),
  entryNotBalanced: (debit: string, credit: string) =>
    new BadRequestException({ code: 'ENTRY_NOT_BALANCED', message: 'Debits and credits must be equal', details: { debit, credit } }),
  entryEmpty: () => new BadRequestException({ code: 'ENTRY_EMPTY', message: 'An entry needs at least two lines' }),
  entryTypeNotManual: () => new BadRequestException({ code: 'ENTRY_TYPE_NOT_MANUAL', message: 'Only income, expense and transfer vouchers are typed by hand' }),
  entryDateInvalid: () => new BadRequestException({ code: 'ENTRY_DATE_INVALID', message: 'The date is not a valid day' }),
  /** The first line error is the `code`; all of them travel in `details`. */
  entryLinesInvalid: (errors: readonly EntryLineError[]) =>
    new BadRequestException({ code: errors[0]?.code ?? 'LINE_AMOUNT_INVALID', message: 'Some lines of the entry are not valid', details: { lines: errors } }),
  reversalReasonRequired: () => new BadRequestException({ code: 'REVERSAL_REASON_REQUIRED', message: 'The reason of a reversal is required (10 to 500 characters)' }),
  accountingPeriodClosed: (period: string) =>
    new ConflictException({ code: 'ACCOUNTING_PERIOD_CLOSED', message: 'The accounting period is closed', details: { period } }),
  attachmentTypeNotAllowed: () =>
    new UnsupportedMediaTypeException({ code: 'ATTACHMENT_TYPE_NOT_ALLOWED', message: 'Only PDF, JPG and PNG files can be attached' }),
  attachmentTooLarge: () => new PayloadTooLargeException({ code: 'ATTACHMENT_TOO_LARGE', message: 'The file is larger than 10 MB' }),
  attachmentNotFound: () => new NotFoundException({ code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found' }),
  // pending postings (HU-CON-02)
  pendingPostingNotFound: () => new NotFoundException({ code: 'PENDING_POSTING_NOT_FOUND', message: 'Pending posting not found' }),
  pendingPostingNotWaiting: () => new ConflictException({ code: 'PENDING_POSTING_NOT_WAITING', message: 'The event is no longer waiting' }),
  dismissReasonRequired: () => new BadRequestException({ code: 'DISMISS_REASON_REQUIRED', message: 'The reason is required (10 to 500 characters)' }),
  // opening entry (HU-CON-13)
  openingEntryExists: () => new ConflictException({ code: 'OPENING_ENTRY_EXISTS', message: 'The company already has a posted opening entry' }),
  openingEntryNotFirst: () =>
    new ConflictException({ code: 'OPENING_ENTRY_NOT_FIRST', message: 'The opening entry must be the first voucher of the fiscal year' }),
  // books (HU-CON-05, 18)
  rangeInvalid: () => new BadRequestException({ code: 'RANGE_INVALID', message: 'The range is not valid: dates must be real days and the start cannot be after the end' }),
  periodRangeCrossesFiscalYear: () =>
    new BadRequestException({ code: 'PERIOD_RANGE_CROSSES_FISCAL_YEAR', message: 'The trial balance covers one fiscal year: both months must belong to it' }),
  formatInvalid: () => new BadRequestException({ code: 'FORMAT_INVALID', message: 'The format is not valid' }),
  openingEntryMissing: () => new NotFoundException({ code: 'OPENING_ENTRY_NOT_FOUND', message: 'There is no opening entry draft to post' }),
  // receivables (HU-CON-03, 14, 15)
  customerNotFound: () => new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' }),
  collectionNotFound: () => new NotFoundException({ code: 'COLLECTION_NOT_FOUND', message: 'Collection not found' }),
  storeCreditRefundNotFound: () => new NotFoundException({ code: 'STORE_CREDIT_REFUND_NOT_FOUND', message: 'Store credit refund not found' }),
  collectionFundsConverted: () => new ConflictException({ code: 'COLLECTION_FUNDS_CONVERTED', message: 'A sale of this collection was cancelled or returned: what it paid is now store credit of the customer, so the collection cannot be cancelled' }),
  collectionDateInvalid: () => new BadRequestException({ code: 'DATE_INVALID', message: 'The date is not a valid day' }),
  collectionInvalid: (code: string, details?: unknown) => new BadRequestException({ code, message: 'The collection does not match what the customer owes', ...(details ? { details } : {}) }),
  paymentAccountRequired: () => new BadRequestException({ code: 'PAYMENT_ACCOUNT_REQUIRED', message: 'A bank method needs the account that receives the money' }),
  paymentAccountNotFound: () => new NotFoundException({ code: 'PAYMENT_ACCOUNT_NOT_FOUND', message: 'Payment account not found' }),
  paymentAccountCurrency: () => new BadRequestException({ code: 'PAYMENT_ACCOUNT_CURRENCY_MISMATCH', message: 'Receivables are in Bs: use an account in Bs' }),
  paymentAccountInactive: () => new ConflictException({ code: 'PAYMENT_ACCOUNT_INACTIVE', message: 'The payment account is inactive' }),
  collectionAlreadyCancelled: () => new ConflictException({ code: 'COLLECTION_ALREADY_CANCELLED', message: 'The document is already cancelled' }),
  cancelReasonRequired: () => new BadRequestException({ code: 'CANCEL_REASON_REQUIRED', message: 'The reason is required (10 to 500 characters)' }),
  cashShiftClosed: () => new ConflictException({ code: 'CASH_SHIFT_CLOSED', message: 'The cash went through a shift that is already closed: it cannot be cancelled' }),
  collectionModified: () => new ConflictException({ code: 'COLLECTION_MODIFIED', message: 'The document changed since it was read' }),
  customerEmailMissing: () => new BadRequestException({ code: 'CUSTOMER_EMAIL_MISSING', message: 'The customer has no e-mail: send one in the request' }),
  customerEmailInvalid: () => new BadRequestException({ code: 'CUSTOMER_EMAIL_INVALID', message: 'The e-mail is not valid' }),
  storeCreditInsufficient: () => new BadRequestException({ code: 'STORE_CREDIT_INSUFFICIENT', message: 'The customer has less store credit than that' }),
  refundCashNeedsShift: () => new BadRequestException({ code: 'CASH_SHIFT_REQUIRED', message: 'Refunding in cash needs your open cash shift' }),
  // monthly close (HU-CON-06)
  periodInvalid: () => new BadRequestException({ code: 'PERIOD_INVALID', message: 'The period must be a month as YYYY-MM' }),
  periodAlreadyClosed: (period: string) => new ConflictException({ code: 'ACCOUNTING_PERIOD_ALREADY_CLOSED', message: 'The accounting period is already closed', details: { period } }),
  periodNotClosed: (period: string) => new ConflictException({ code: 'ACCOUNTING_PERIOD_NOT_CLOSED', message: 'The accounting period is not closed', details: { period } }),
  periodModified: () => new ConflictException({ code: 'PERIOD_MODIFIED', message: 'The period changed since it was read' }),
  closeBlocked: (blockers: string[]) => new ConflictException({ code: 'CLOSE_BLOCKED', message: 'The month cannot close while the checklist has blockers', details: { blockers } }),
  nextPeriodClosed: (period: string) => new ConflictException({ code: 'NEXT_PERIOD_CLOSED', message: 'The next month is closed: reopen it first', details: { period } }),
  fiscalYearClosed: () => new ConflictException({ code: 'FISCAL_YEAR_CLOSED', message: 'The fiscal year is closed: reopen it first' }),
  closeReason: (code: 'REASON_REQUIRED' | 'REASON_TOO_SHORT' | 'REASON_TOO_LONG') =>
    new BadRequestException({ code, message: 'The reason to reopen the month is required (10 to 500 characters)' }),
};
