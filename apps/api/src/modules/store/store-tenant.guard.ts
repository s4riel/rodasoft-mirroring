import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { CompaniesService } from '../tenancy/companies.service';

/** Company served when the request names none (a bare `localhost` in development), same default as the Google sign-in. */
export const STORE_DEFAULT_COMPANY = 'rodalaser';

/**
 * The store has no session, so `TenantGuard` lets its routes through without setting a company. This guard fills the gap: it takes the slug
 * the CLS middleware read from `X-Company`, the host or `?company=` (see `resolveCompanySlug`), checks the company exists and is active, and
 * puts its id in the request context. From there every query goes through `prisma.tenant` as usual. An unknown company answers 404.
 */
@Injectable()
export class StoreTenantGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService<AppClsStore>,
    private readonly companies: CompaniesService,
  ) {}

  async canActivate(): Promise<boolean> {
    // the default only helps a bare `localhost` in development; in production an unrecognised host must not show another brand's catalogue
    const named = this.cls.get('companySlug');
    if (!named && process.env['NODE_ENV'] === 'production') {
      throw new NotFoundException({ code: 'COMPANY_NOT_FOUND', message: 'The host does not belong to a company' });
    }
    const slug = named ?? STORE_DEFAULT_COMPANY;
    this.cls.set('companySlug', slug);
    this.cls.set('companyId', await this.companies.idBySlug(slug));
    return true;
  }
}
