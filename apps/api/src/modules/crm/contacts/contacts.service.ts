import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CustomerContactItem, SaveContactInput } from '@rodasoft/domain';
import { AuditService } from '../../../common/audit/audit.service';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { crmErrors } from '../crm.errors';
import { CrmCustomersService } from '../customers/crm-customers.service';

type ContactRow = Prisma.CustomerContactGetPayload<object>;

const toItem = (row: ContactRow): CustomerContactItem => ({
  id: row.id,
  customerId: row.customerId,
  name: row.name,
  role: row.role,
  phone: row.phone,
  whatsapp: row.whatsapp,
  email: row.email,
  note: row.note,
  isPrimary: row.isPrimary,
});

/**
 * Contacts of a customer (HU-CRM-07). A customer has at most one primary contact (a partial unique index backs it): setting one clears the
 * others in the same transaction, the first contact is primary, and deleting the primary promotes the oldest of the rest.
 */
@Injectable()
export class ContactsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly customers: CrmCustomersService,
  ) {}

  async list(customerId: string): Promise<CustomerContactItem[]> {
    await this.customers.requireVisible(customerId);
    const rows = await this.prisma.tenant.customerContact.findMany({ where: { customerId }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    return rows.map(toItem);
  }

  async create(customerId: string, input: SaveContactInput): Promise<CustomerContactItem> {
    await this.customers.requireVisible(customerId);
    return this.prisma.tenant.$transaction(async (tx) => {
      // the customer row serializes contact changes, so two requests cannot both leave a primary behind
      await this.customers.lock(tx, customerId);
      const count = await tx.customerContact.count({ where: { customerId } });
      const primary = input.isPrimary === true || count === 0;
      if (primary) await tx.customerContact.updateMany({ where: { customerId, isPrimary: true }, data: { isPrimary: false } });
      const row = await tx.customerContact.create({
        data: { customerId, name: input.name.trim(), role: input.role ?? null, phone: input.phone ?? null, whatsapp: input.whatsapp ?? null, email: input.email ?? null, note: input.note ?? null, isPrimary: primary } as Prisma.CustomerContactUncheckedCreateInput,
      });
      await this.audit.log({ action: 'crm.contact.create', entity: 'Customer', entityId: customerId, after: { contactId: row.id, name: row.name, isPrimary: primary } }, tx as unknown as Prisma.TransactionClient);
      return toItem(row);
    });
  }

  async update(customerId: string, contactId: string, input: SaveContactInput): Promise<CustomerContactItem> {
    await this.customers.requireVisible(customerId);
    return this.prisma.tenant.$transaction(async (tx) => {
      await this.customers.lock(tx, customerId);
      const current = await tx.customerContact.findFirst({ where: { id: contactId, customerId } });
      if (!current) throw crmErrors.contactNotFound();
      // the primary one stays primary until another is chosen: a customer with contacts always has one
      const primary = input.isPrimary === undefined ? current.isPrimary : input.isPrimary || current.isPrimary;
      if (primary && !current.isPrimary) await tx.customerContact.updateMany({ where: { customerId, isPrimary: true }, data: { isPrimary: false } });
      const row = await tx.customerContact.update({
        where: { id: contactId },
        data: { name: input.name.trim(), role: input.role ?? null, phone: input.phone ?? null, whatsapp: input.whatsapp ?? null, email: input.email ?? null, note: input.note ?? null, isPrimary: primary },
      });
      await this.audit.log(
        { action: 'crm.contact.update', entity: 'Customer', entityId: customerId, before: { contactId, name: current.name, isPrimary: current.isPrimary }, after: { contactId, name: row.name, isPrimary: row.isPrimary } },
        tx as unknown as Prisma.TransactionClient,
      );
      return toItem(row);
    });
  }

  async setPrimary(customerId: string, contactId: string): Promise<CustomerContactItem> {
    await this.customers.requireVisible(customerId);
    return this.prisma.tenant.$transaction(async (tx) => {
      await this.customers.lock(tx, customerId);
      const current = await tx.customerContact.findFirst({ where: { id: contactId, customerId } });
      if (!current) throw crmErrors.contactNotFound();
      if (!current.isPrimary) {
        await tx.customerContact.updateMany({ where: { customerId, isPrimary: true }, data: { isPrimary: false } });
        await tx.customerContact.update({ where: { id: contactId }, data: { isPrimary: true } });
        await this.audit.log({ action: 'crm.contact.primary', entity: 'Customer', entityId: customerId, after: { contactId } }, tx as unknown as Prisma.TransactionClient);
      }
      return toItem((await tx.customerContact.findFirst({ where: { id: contactId } })) as ContactRow);
    });
  }

  async remove(customerId: string, contactId: string): Promise<void> {
    await this.customers.requireVisible(customerId);
    await this.prisma.tenant.$transaction(async (tx) => {
      await this.customers.lock(tx, customerId);
      const current = await tx.customerContact.findFirst({ where: { id: contactId, customerId } });
      if (!current) throw crmErrors.contactNotFound();
      await tx.customerContact.delete({ where: { id: contactId } });
      if (current.isPrimary) {
        const oldest = await tx.customerContact.findFirst({ where: { customerId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
        if (oldest) await tx.customerContact.update({ where: { id: oldest.id }, data: { isPrimary: true } });
      }
      await this.audit.log({ action: 'crm.contact.delete', entity: 'Customer', entityId: customerId, before: { contactId, name: current.name, isPrimary: current.isPrimary } }, tx as unknown as Prisma.TransactionClient);
    });
  }
}
