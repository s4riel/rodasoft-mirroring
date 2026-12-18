import { Injectable } from '@nestjs/common';
import type { Permission } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { MembershipService } from '../../access/membership.service';

/** What the caller of a report may see beyond the route's permission. */
@Injectable()
export class ReportUserService {
  constructor(
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
  ) {}

  async can(permission: Permission): Promise<boolean> {
    const membershipId = this.cls.get('membershipId');
    return membershipId ? (await this.membership.permissions(membershipId)).has(permission) : false;
  }

  /** Costs and margins show only with `inventory.costs.view` (decision #54): without it the API leaves them out. */
  canViewCosts(): Promise<boolean> {
    return this.can('inventory.costs.view');
  }
}
