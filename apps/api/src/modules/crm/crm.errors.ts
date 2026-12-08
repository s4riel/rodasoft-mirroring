import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

/** Errors of the CRM module (HU-CRM-01…12). The ERP translates each `code` into Spanish. */
export const crmErrors = {
  // customers
  customerNotFound: () => new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' }),
  customerNitNotFound: () => new ConflictException({ code: 'CUSTOMER_NIT_NOT_FOUND', message: 'The SIAT does not know this NIT' }),
  customerSectorNotFound: () => new NotFoundException({ code: 'CUSTOMER_SECTOR_NOT_FOUND', message: 'Sector not found' }),
  customerSellerInvalid: () =>
    new BadRequestException({ code: 'CUSTOMER_SELLER_INVALID', message: 'The seller is not an active member who can manage customers' }),
  customerCreditForbidden: () =>
    new ForbiddenException({ code: 'CUSTOMER_CREDIT_FORBIDDEN', message: 'Only Management changes the credit conditions and the discount of a customer' }),
  expectedVersionRequired: () => new BadRequestException({ code: 'EXPECTED_UPDATED_AT_REQUIRED', message: 'Send the updatedAt of the record you read: an edit without it could overwrite someone else' }),
  customerModified: () => new ConflictException({ code: 'CUSTOMER_MODIFIED', message: 'The customer changed since it was read' }),
  // contacts
  contactNotFound: () => new NotFoundException({ code: 'CONTACT_NOT_FOUND', message: 'Contact not found' }),
  // credit
  creditTermInvalid: () => new BadRequestException({ code: 'CREDIT_TERM_INVALID', message: 'The term must be cash, 1 to 365 days or a future date' }),
  creditUntilPast: () => new BadRequestException({ code: 'CREDIT_UNTIL_PAST', message: 'The limit date must be after today' }),
  creditReasonRequired: () => new BadRequestException({ code: 'CREDIT_REASON_REQUIRED', message: 'The reason for the change is required' }),
  // opportunities
  opportunityNotFound: () => new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity not found' }),
  opportunityClosed: () => new ConflictException({ code: 'OPPORTUNITY_CLOSED', message: 'A won or lost opportunity cannot be edited: reopen it first' }),
  opportunityModified: () => new ConflictException({ code: 'OPPORTUNITY_MODIFIED', message: 'The opportunity changed since it was read' }),
  opportunityQuoteMismatch: () => new BadRequestException({ code: 'OPPORTUNITY_QUOTE_MISMATCH', message: 'The quote does not belong to the customer' }),
  quoteNotFound: () => new NotFoundException({ code: 'QUOTE_NOT_FOUND', message: 'Quote not found' }),
  opportunityLostReasonRequired: () =>
    new BadRequestException({ code: 'OPPORTUNITY_LOST_REASON_REQUIRED', message: 'A lost opportunity needs a reason from the list' }),
  opportunityLostCommentTooLong: () => new BadRequestException({ code: 'OPPORTUNITY_LOST_COMMENT_TOO_LONG', message: 'The comment is too long' }),
  opportunityDateInvalid: () => new BadRequestException({ code: 'OPPORTUNITY_DATE_INVALID', message: 'The expected close is not a valid day' }),
  opportunityAmountInvalid: () => new BadRequestException({ code: 'OPPORTUNITY_AMOUNT_INVALID', message: 'The amount must be a positive amount in Bs' }),
  invalidTransition: (from: string, event: string) =>
    new ConflictException({ code: 'INVALID_TRANSITION', message: `Transition not allowed: "${event}" from "${from}"`, details: { from, event } }),
  customerInactive: () => new ConflictException({ code: 'CUSTOMER_INACTIVE', message: 'The customer is inactive' }),
  // activities
  activityNotFound: () => new NotFoundException({ code: 'ACTIVITY_NOT_FOUND', message: 'Activity not found' }),
  activityAlreadyCompleted: () => new ConflictException({ code: 'ACTIVITY_ALREADY_COMPLETED', message: 'The activity is already completed' }),
  activityContactMismatch: () => new BadRequestException({ code: 'ACTIVITY_CONTACT_MISMATCH', message: 'The contact does not belong to the customer' }),
  activityOpportunityMismatch: () =>
    new BadRequestException({ code: 'ACTIVITY_OPPORTUNITY_MISMATCH', message: 'The opportunity does not belong to the customer' }),
  activityResultRequired: () => new BadRequestException({ code: 'ACTIVITY_RESULT_REQUIRED', message: 'The result of the activity is required' }),
  activityDateInvalid: () => new BadRequestException({ code: 'ACTIVITY_DATE_INVALID', message: 'The date or time is not valid' }),
  noPermission: () => new ForbiddenException({ code: 'NO_PERMISSION', message: 'You do not have permission to do this' }),
  // segments
  segmentNotFound: () => new NotFoundException({ code: 'SEGMENT_NOT_FOUND', message: 'Segment not found' }),
  segmentRulesInvalid: (reason: string) =>
    new BadRequestException({ code: 'SEGMENT_RULES_INVALID', message: 'The rules of the segment are not valid', details: { reason } }),
  // files and import
  fileRequired: () => new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file' }),
  importFileInvalid: () => new BadRequestException({ code: 'IMPORT_FILE_INVALID', message: 'The file is not a valid .xlsx' }),
  importTooManyRows: (max: number) => new BadRequestException({ code: 'IMPORT_TOO_MANY_ROWS', message: 'The file has too many rows', details: { max } }),
  importHeadersMissing: (missing: string[]) =>
    new BadRequestException({ code: 'IMPORT_HEADERS_MISSING', message: 'The file lacks required columns', details: { missing } }),
  invalidFilter: (field: string) => new BadRequestException({ code: 'INVALID_FILTER', message: 'Invalid filter', details: { field } }),
};
