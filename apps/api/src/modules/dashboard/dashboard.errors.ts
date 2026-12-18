import { ForbiddenException } from '@nestjs/common';

/** Errors of the dashboard module. The ERP translates each `code` into Spanish. */
export const dashboardErrors = {
  branchForbidden: () => new ForbiddenException({ code: 'DASHBOARD_BRANCH_FORBIDDEN', message: 'You cannot see the dashboard of this branch' }),
};
