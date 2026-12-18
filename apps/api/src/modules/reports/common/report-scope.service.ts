import { Injectable } from '@nestjs/common';
import { previousRange, reportRangeError, type ReportRange } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { MembershipService } from '../../access/membership.service';
import { dayStart, nextDayStart } from '../../inventory/business-days';
import { reportErrors } from '../reports.errors';
import type { ReportQueryDto } from './report-query.dto';

/** A range of business days with the instants that bound it: `fromAt` included, `toAt` excluded. */
export interface ScopeRange extends ReportRange {
  fromAt: Date;
  toAt: Date;
}

/** What a report may read: the validated range, the comparison range and the branches the user may see. */
export interface ReportScope extends ScopeRange {
  previous?: ScopeRange;
  /** `null` = every branch of the company (the user operates all of them and asked for none in particular). */
  branchIds: string[] | null;
}

const bound = (range: ReportRange): ScopeRange => ({ ...range, fromAt: dayStart(range.from), toAt: nextDayStart(range.to) });

@Injectable()
export class ReportScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly membership: MembershipService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  async resolve(query: Pick<ReportQueryDto, 'from' | 'to' | 'branchId' | 'compare'>): Promise<ReportScope> {
    const error = reportRangeError({ from: query.from, to: query.to });
    if (error === 'RANGE_TOO_LONG') throw reportErrors.rangeTooLarge();
    if (error) throw reportErrors.invalidRange();

    return {
      ...bound(query),
      ...(query.compare ? { previous: bound(previousRange(query.from, query.to, 'period')) } : {}),
      branchIds: await this.branches(query.branchId),
    };
  }

  /** The branch asked for (only if the user operates it) or all the branches the user operates. */
  private async branches(branchId: string | undefined): Promise<string[] | null> {
    const membershipId = this.cls.get('membershipId');
    const allowed = membershipId ? await this.membership.operableBranchIds(membershipId) : [];
    if (!branchId) return allowed;
    if (allowed && !allowed.includes(branchId)) throw reportErrors.branchForbidden();
    // a branch of another company does not exist for this one
    const branch = await this.prisma.tenant.branch.findFirst({ where: { id: branchId }, select: { id: true } });
    if (!branch) throw reportErrors.branchForbidden();
    return [branchId];
  }
}
