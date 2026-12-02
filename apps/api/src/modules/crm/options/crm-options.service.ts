import { Injectable } from '@nestjs/common';
import type { CrmOptions, CrmSeller } from '@rodasoft/domain';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { SettingsService } from '../../../common/settings/settings.service';
import { CrmVisibilityService } from '../crm-visibility.service';

/** The lists the CRM forms and filters need: sectors, selling users and the CRM settings the screens read. */
@Injectable()
export class CrmOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly visibility: CrmVisibilityService,
  ) {}

  async get(): Promise<CrmOptions> {
    const [sectors, sellers, creditTermDays, opportunityStages, stageProbabilities, threshold, reminderChannels, visibility] = await Promise.all([
      this.prisma.tenant.customerSector.findMany({ where: { status: 'ACTIVE' }, orderBy: [{ position: 'asc' }, { name: 'asc' }], select: { id: true, name: true } }),
      this.sellers(),
      this.settings.get('sales.creditTermDays'),
      this.settings.get('crm.opportunityStages'),
      this.settings.get('crm.stageProbabilities'),
      this.settings.get('crm.opportunitySuggestThreshold'),
      this.settings.get('crm.reminderChannels'),
      this.visibility.resolve(),
    ]);
    return {
      sectors,
      sellers,
      creditTermDays,
      opportunityStages,
      stageProbabilities,
      opportunitySuggestThreshold: threshold,
      reminderChannels,
      seesAll: visibility.all,
    };
  }

  /** Active members who can manage customers: the ones a customer or an opportunity can be assigned to (decision: role `seller` and up). */
  async sellers(): Promise<CrmSeller[]> {
    const memberships = await this.prisma.tenant.membership.findMany({
      where: {
        status: 'ACTIVE',
        user: { status: 'ACTIVE' },
        role: { permissions: { some: { permissionKey: 'crm.customers.manage' } } },
      },
      select: { user: { select: { id: true, name: true } } },
    });
    return memberships.map((membership) => membership.user).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** Whether the user is a valid seller of the company. */
  async isSeller(userId: string): Promise<boolean> {
    return (await this.sellers()).some((seller) => seller.id === userId);
  }
}
