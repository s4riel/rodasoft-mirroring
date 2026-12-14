import { BadRequestException, ConflictException, NotFoundException, PayloadTooLargeException, ServiceUnavailableException, UnprocessableEntityException, UnsupportedMediaTypeException } from '@nestjs/common';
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
  // statements and legal books (HU-CON-19, 20, 21, 22)
  statementDateOutOfBooks: () =>
    new BadRequestException({ code: 'STATEMENT_DATE_OUT_OF_BOOKS', message: 'The date is not inside any fiscal year of the books' }),
  invalidFolio: () => new BadRequestException({ code: 'INVALID_FOLIO', message: 'The first folio must be a whole number from 1' }),
  legalBookExportInProgress: () =>
    new ConflictException({ code: 'LEGAL_BOOK_EXPORT_IN_PROGRESS', message: 'Another export of this book is running: wait for it to finish so the folios do not overlap' }),
  legalBookServerBusy: () => new ServiceUnavailableException({ code: 'LEGAL_BOOK_SERVER_BUSY', message: 'Too many legal books are being generated right now: try again in a moment' }),
  legalBookFoliosExhausted: () => new ConflictException({ code: 'LEGAL_BOOK_FOLIOS_EXHAUSTED', message: 'The book used up its folios: type the folio to start from' }),
  legalBookUnknown: () => new NotFoundException({ code: 'LEGAL_BOOK_NOT_FOUND', message: 'Unknown legal book' }),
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
  // banks (HU-CON-16, 17, 04)
  bankAccountNotFound: () => new NotFoundException({ code: 'BANK_ACCOUNT_NOT_FOUND', message: 'Bank account not found' }),
  bankAccountInactive: () => new ConflictException({ code: 'BANK_ACCOUNT_INACTIVE', message: 'The bank account is inactive' }),
  bankAccountCurrencyLocked: () => new ConflictException({ code: 'BANK_ACCOUNT_CURRENCY_LOCKED', message: 'The currency of an account with movements cannot change' }),
  bankAccountInUse: () => new ConflictException({ code: 'BANK_ACCOUNT_IN_USE', message: 'The bank account has an open reconciliation or unposted movements: finish them first' }),
  posMethodTaken: (methods: string[]) => new ConflictException({ code: 'POS_METHOD_TAKEN', message: 'Another bank account already receives that POS method', details: { methods } }),
  bankMovementNotFound: () => new NotFoundException({ code: 'BANK_MOVEMENT_NOT_FOUND', message: 'Bank movement not found' }),
  bankMovementInvalid: (code: string) => new BadRequestException({ code, message: 'The bank movement is not valid' }),
  bankMovementAlreadyCancelled: () => new ConflictException({ code: 'BANK_MOVEMENT_ALREADY_CANCELLED', message: 'The movement is already cancelled' }),
  bankMovementModified: () => new ConflictException({ code: 'BANK_MOVEMENT_MODIFIED', message: 'The movement changed since it was read' }),
  movementNotPosted: () => new ConflictException({ code: 'MOVEMENT_NOT_POSTED', message: 'The movement is not booked yet: wait for its entry before cancelling it' }),
  lineAlreadyHasVoucher: () => new ConflictException({ code: 'LINE_ALREADY_HAS_VOUCHER', message: 'A voucher was already created from this statement line' }),
  movementReconciled: () => new ConflictException({ code: 'MOVEMENT_RECONCILED', message: 'The movement is matched in a closed bank reconciliation: reopen it first' }),
  transferSameAccount: () => new BadRequestException({ code: 'TRANSFER_SAME_ACCOUNT', message: 'A transfer needs two different accounts' }),
  exchangeRateRequired: () => new BadRequestException({ code: 'EXCHANGE_RATE_REQUIRED', message: 'An account in USD needs the exchange rate of the day' }),
  templateRequired: () => new BadRequestException({ code: 'TEMPLATE_REQUIRED', message: 'Map the columns of the file first' }),
  templateInvalid: () => new BadRequestException({ code: 'TEMPLATE_INVALID', message: 'The column mapping is not valid' }),
  statementNotFound: () => new NotFoundException({ code: 'STATEMENT_NOT_FOUND', message: 'Statement not found' }),
  statementUnbalanced: (expected: string, difference: string) => new BadRequestException({ code: 'STATEMENT_UNBALANCED', message: 'Opening balance plus the lines does not equal the closing balance', details: { expected, difference } }),
  statementOpeningMismatch: (expected: string) => new BadRequestException({ code: 'STATEMENT_OPENING_MISMATCH', message: 'The opening balance must be the closing balance of the previous statement', details: { expected } }),
  statementInvalidRows: (count: number) => new BadRequestException({ code: 'STATEMENT_ROWS_INVALID', message: 'The file has rows that cannot be read', details: { count } }),
  statementNothingNew: () => new BadRequestException({ code: 'STATEMENT_NOTHING_NEW', message: 'Every line of the file was already imported' }),
  statementTooLong: (max: number) => new BadRequestException({ code: 'STATEMENT_TOO_LONG', message: 'The file has too many lines', details: { max } }),
  statementLinesMatched: () => new ConflictException({ code: 'STATEMENT_LINES_MATCHED', message: 'A line of this statement is already matched: undo the matches first' }),
  matchAmountMismatch: () => new BadRequestException({ code: 'MATCH_AMOUNT_MISMATCH', message: 'The statement line and the book lines must have the same amount' }),
  lineAlreadyMatched: () => new ConflictException({ code: 'LINE_ALREADY_MATCHED', message: 'A line is already matched' }),
  matchLineNotFound: () => new NotFoundException({ code: 'MATCH_LINE_NOT_FOUND', message: 'A line is not part of this reconciliation' }),
  matchGroupNotFound: () => new NotFoundException({ code: 'MATCH_GROUP_NOT_FOUND', message: 'Match not found' }),
  reconciliationNotBalanced: (reasons: string[]) => new ConflictException({ code: 'RECONCILIATION_NOT_BALANCED', message: 'The reconciliation cannot close yet', details: { reasons } }),
  reconciliationClosed: () => new ConflictException({ code: 'RECONCILIATION_CLOSED', message: 'The reconciliation is closed: reopen it to change it' }),
  reconciliationNotClosed: () => new ConflictException({ code: 'RECONCILIATION_NOT_CLOSED', message: 'The reconciliation is not closed' }),
  reconciliationModified: () => new ConflictException({ code: 'RECONCILIATION_MODIFIED', message: 'The reconciliation changed since it was read' }),
  previousReconciliationOpen: (period: string) => new ConflictException({ code: 'PREVIOUS_RECONCILIATION_OPEN', message: 'Close the previous month first', details: { period } }),
  nextReconciliationClosed: (period: string) => new ConflictException({ code: 'NEXT_RECONCILIATION_CLOSED', message: 'The next month is closed: reopen it first', details: { period } }),
  reconciliationAlreadyStarted: () => new ConflictException({ code: 'RECONCILIATION_ALREADY_STARTED', message: 'The reconciliation of this account already started' }),
  reconciliationReasonRequired: () => new BadRequestException({ code: 'RECONCILIATION_REASON_REQUIRED', message: 'Write the reason to reopen (10 to 500 characters)' }),
  statementLineDirection: () => new BadRequestException({ code: 'STATEMENT_LINE_DIRECTION', message: 'A charge or ITF is money out and an interest is money in' }),
  closingBalanceRequired: () => new BadRequestException({ code: 'CLOSING_BALANCE_REQUIRED', message: 'Enter the closing balance of the statement' }),
  openingBalanceRequired: () => new BadRequestException({ code: 'OPENING_BALANCE_REQUIRED', message: 'Enter the balance the books had when the reconciliation starts' }),
  // fixed assets (HU-CON-29, 30)
  assetNotFound: () => new NotFoundException({ code: 'ASSET_NOT_FOUND', message: 'Fixed asset not found' }),
  assetCategoryNotFound: () => new NotFoundException({ code: 'ASSET_CATEGORY_NOT_FOUND', message: 'Asset category not found' }),
  assetCategoryCodeTaken: () => new ConflictException({ code: 'ASSET_CATEGORY_CODE_TAKEN', message: 'Another category already uses this code' }),
  assetCategoryHasAssets: () => new ConflictException({ code: 'CATEGORY_HAS_ASSETS', message: 'The category has assets: its accounts and depreciation cannot change' }),
  assetCategoryInactive: () => new ConflictException({ code: 'ASSET_CATEGORY_INACTIVE', message: 'The category is inactive' }),
  assetInvalid: (code: string) => new BadRequestException({ code: `ASSET_${code}`, message: 'The asset data is not valid' }),
  assetCategoryRateLocked: () => new ConflictException({ code: 'CATEGORY_RATE_LOCKED', message: 'The category already has posted depreciation: its rate and life cannot change' }),
  depreciationAlreadyPosted: (period: string) => new ConflictException({ code: 'DEPRECIATION_ALREADY_POSTED', message: 'A depreciation run already covers the disposal month: cancel it first', details: { period } }),
  assetAlreadyDisposed: () => new ConflictException({ code: 'ASSET_ALREADY_DISPOSED', message: 'The asset already left the books' }),
  assetModified: () => new ConflictException({ code: 'ASSET_MODIFIED', message: 'The asset changed since it was read' }),
  purchaseInvoiceValueExceeded: () => new BadRequestException({ code: 'PURCHASE_INVOICE_VALUE_EXCEEDED', message: 'The assets of this invoice would add up to more than its net value' }),
  purchaseInvoiceNotRegistered: () => new BadRequestException({ code: 'PURCHASE_INVOICE_NOT_REGISTERED', message: 'Pick a registered purchase invoice' }),
  assetAccountInvalid: () => new BadRequestException({ code: 'ASSET_ACCOUNT_INVALID', message: 'The account must be an active account that accepts entries' }),
  depreciationPending: (period: string) => new ConflictException({ code: 'DEPRECIATION_PENDING', message: 'Post the depreciation up to the month before the disposal first', details: { period } }),
  previousRunMissing: (period: string) => new ConflictException({ code: 'PREVIOUS_RUN_MISSING', message: 'Post the depreciation of the previous month first', details: { period } }),
  runAlreadyPosted: (period: string) => new ConflictException({ code: 'RUN_ALREADY_POSTED', message: 'The depreciation of this month is already posted', details: { period } }),
  runNotLatest: () => new ConflictException({ code: 'RUN_NOT_LATEST', message: 'Only the latest depreciation run can be cancelled' }),
  runNotFound: () => new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'Depreciation run not found' }),
  runAlreadyCancelled: () => new ConflictException({ code: 'RUN_ALREADY_CANCELLED', message: 'The depreciation run is already cancelled' }),
  runNotPosted: () => new ConflictException({ code: 'RUN_NOT_POSTED', message: 'The run is not booked yet: wait for its entry before cancelling it' }),
  nothingToDepreciate: (period: string) => new BadRequestException({ code: 'NOTHING_TO_DEPRECIATE', message: 'No asset has depreciation in this month', details: { period } }),
  depreciationMonthNotEnded: (period: string) => new UnprocessableEntityException({ code: 'DEPRECIATION_MONTH_NOT_ENDED', message: 'The month can be depreciated from its last day', details: { period } }),
  runPeriodInvalid: () => new BadRequestException({ code: 'RUN_PERIOD_INVALID', message: 'The month is not valid or has not ended' }),
  runReasonRequired: () => new BadRequestException({ code: 'RUN_REASON_REQUIRED', message: 'Write the reason to cancel (10 to 500 characters)' }),
};
