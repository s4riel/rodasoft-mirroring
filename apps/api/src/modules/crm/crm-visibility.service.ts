import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { SettingsService } from '../../common/settings/settings.service';
import { MembershipService } from '../access/membership.service';

/** What the caller may see of the CRM (decision #62). Lists, details, exports and counters all go through it so they cannot drift. */
export interface CrmVisibility {
  /** Narrows a customer query: everything with `crm.visibility = ALL` or `crm.customers.view-all`, otherwise the customers assigned to the caller. */
  customerWhere: Prisma.CustomerWhereInput;
  /** Narrows an opportunity query the same way, by owner. */
  opportunityWhere: Prisma.OpportunityWhereInput;
  /** Whether the caller sees every seller's customers and opportunities. */
  all: boolean;
  /** Whether the caller may see the activities of other sellers (`crm.activities.view-all`). */
  activitiesAll: boolean;
  userId: string;
}

@Injectable()
export class CrmVisibilityService {
  constructor(
    private readonly cls: ClsService<AppClsStore>,
    private readonly membership: MembershipService,
    private readonly settings: SettingsService,
  ) {}

  async resolve(): Promise<CrmVisibility> {
    const membershipId = this.cls.get('membershipId');
    // no user in the context sees nothing: an empty id matches no row
    const userId = this.cls.get('userId') ?? '';
    const granted = membershipId ? await this.membership.permissions(membershipId) : new Set<string>();
    const visibility = await this.settings.get('crm.visibility');
    const all = visibility === 'ALL' || granted.has('crm.customers.view-all');
    return {
      customerWhere: all ? {} : { assignedUserId: userId },
      opportunityWhere: all ? {} : { ownerId: userId },
      all,
      activitiesAll: granted.has('crm.activities.view-all'),
      userId,
    };
  }

  /** Whether the caller holds a permission (the credit fields of the customer form, the seller filter of the agenda). */
  async can(permission: string): Promise<boolean> {
    const membershipId = this.cls.get('membershipId');
    const granted = membershipId ? await this.membership.permissions(membershipId) : new Set<string>();
    return granted.has(permission);
  }
}
