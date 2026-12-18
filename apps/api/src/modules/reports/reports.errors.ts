import { BadRequestException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { REPORT_MAX_DAYS } from '@rodasoft/domain';

/** Errors of the reports module. The ERP translates each `code` into Spanish. */
export const reportErrors = {
  rangeTooLarge: () => new BadRequestException({ code: 'REPORT_RANGE_TOO_LARGE', message: 'The range is too long', details: { maxDays: REPORT_MAX_DAYS } }),
  invalidRange: () => new BadRequestException({ code: 'REPORT_INVALID_RANGE', message: 'The range is not valid: both days must exist and "from" cannot be after "to"' }),
  branchForbidden: () => new ForbiddenException({ code: 'REPORT_BRANCH_FORBIDDEN', message: 'You cannot see the reports of this branch' }),
  costsRequired: () => new ForbiddenException({ code: 'REPORT_COSTS_REQUIRED', message: 'This report shows costs and margins: it needs the permission to view costs' }),
  timeout: () => new ServiceUnavailableException({ code: 'REPORT_TIMEOUT', message: 'The report took too long: narrow the range or the branch' }),
};
