import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { checkUpload, UPLOAD_CONTENT_TYPE, type SettingsCompany, type UpdateCompanyInput } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { isUniqueViolation } from '../settings-validation';
import { settingsErrors } from '../settings.errors';

type Row = Prisma.CompanyGetPayload<object>;

const audited = (row: Row) => ({ legalName: row.legalName, tradeName: row.tradeName, nit: row.nit, phone: row.phone, email: row.email, address: row.address });

/** Company data (HU-CFG-01). The slug and the brand are read-only: the URL defines them (HU-BC-04). */
@Injectable()
export class CompanyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private get companyId(): string {
    return this.cls.get('companyId') ?? '';
  }

  async get(): Promise<SettingsCompany> {
    const row = await this.prisma.company.findUniqueOrThrow({ where: { id: this.companyId } });
    return this.present(row, await this.isNitLocked());
  }

  async update(input: UpdateCompanyInput): Promise<SettingsCompany> {
    const locked = await this.isNitLocked();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const current = await tx.company.findUniqueOrThrow({ where: { id: this.companyId } });
        if (input.nit !== undefined && input.nit !== current.nit && locked) throw settingsErrors.nitLocked();
        const updated = await tx.company.update({ where: { id: current.id }, data: input });
        await this.audit.log({ action: 'settings.company.update', entity: 'Company', entityId: current.id, before: audited(current), after: audited(updated) }, tx);
        return updated;
      });
      return this.present(row, locked);
    } catch (error) {
      if (isUniqueViolation(error)) throw settingsErrors.nitTaken();
      throw error;
    }
  }

  /** Stores a new logo (JPG, PNG or WebP, up to 5 MB) and forgets the old one. */
  async setLogo(file: { buffer: Buffer } | undefined): Promise<SettingsCompany> {
    if (!file?.buffer?.length) throw settingsErrors.logoRequired();
    const checked = checkUpload('photo', file.buffer);
    if ('rejection' in checked) throw checked.rejection === 'FILE_TOO_LARGE' ? settingsErrors.logoTooLarge() : settingsErrors.logoUnsupported();
    if (checked.type === 'pdf') throw settingsErrors.logoUnsupported();
    const key = await this.storage.save(this.companyId, 'photo', file.buffer, checked.type, 'company-logo');
    const current = await this.prisma.company.findUniqueOrThrow({ where: { id: this.companyId } });
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.company.update({ where: { id: current.id }, data: { logoKey: key } });
      await this.audit.log({ action: 'settings.company.logo', entity: 'Company', entityId: current.id, before: { logoKey: current.logoKey }, after: { logoKey: key } }, tx);
      return updated;
    });
    if (current.logoKey) await this.storage.remove(current.logoKey);
    return this.present(row, await this.isNitLocked());
  }

  async logo(): Promise<{ content: Buffer; contentType: string }> {
    const row = await this.prisma.company.findUniqueOrThrow({ where: { id: this.companyId } });
    const content = row.logoKey ? await this.storage.read(row.logoKey) : null;
    if (!content) throw settingsErrors.logoNotFound();
    const type = checkUpload('photo', content);
    return { content, contentType: 'type' in type ? UPLOAD_CONTENT_TYPE[type.type] : 'application/octet-stream' };
  }

  /** The NIT is the one printed on the invoices: it is frozen once SIAT is in production. */
  private async isNitLocked(): Promise<boolean> {
    const siat = await this.prisma.siatSettings.findUnique({ where: { companyId: this.companyId }, select: { environment: true } });
    return siat?.environment === 'PRODUCTION';
  }

  private present(row: Row, nitLocked: boolean): SettingsCompany {
    return {
      id: row.id,
      slug: row.slug,
      brand: row.brand,
      legalName: row.legalName,
      tradeName: row.tradeName,
      nit: row.nit,
      phone: row.phone,
      email: row.email,
      address: row.address,
      hasLogo: !!row.logoKey,
      nitLocked,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
