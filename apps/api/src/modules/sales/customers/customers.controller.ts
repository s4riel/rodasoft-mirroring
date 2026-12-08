import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  ValidationError,
  ValidationPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CustomerCreditBalance, CustomerListResponse, CustomerSummary } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { MembershipService } from '../../access/membership.service';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { CustomerListQueryDto, SaveCustomerDto, UpdateCustomerDto } from './customers.dto';
import { customerErrors } from './customers.errors';
import { CustomersService } from './customers.service';

function strictValidationPipe(code: string, message: string): ValidationPipe {
  return new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: (errors: ValidationError[]) =>
      new BadRequestException({ code, message, details: errors.map((e) => ({ field: e.property, constraints: e.constraints })) }),
  });
}

const filterPipe = strictValidationPipe('INVALID_FILTER', 'Invalid filter');
const bodyPipe = strictValidationPipe('VALIDATION_FAILED', 'Invalid request');
/** A malformed id is simply a customer that does not exist. */
const customerIdPipe = new ParseUUIDPipe({ exceptionFactory: () => customerErrors.notFound() });

/** HU-VEN-37 · The customer form of Management: data, NIT, credit flag and discount. */
@ApiTags('sales')
@ApiBearerAuth()
@Controller('sales/customers')
@RequirePermissions('sales.customers.manage')
export class CustomersController {
  constructor(
    private readonly customers: CustomersService,
    private readonly membership: MembershipService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  /**
   * The credit flag and the discount are Management's (HU-CRM-05): this form predates the CRM, so it asks for the same permission as the
   * CRM endpoint (`crm.credit.approve`) whenever it would change either.
   */
  private async requireCreditPermission(changes: boolean): Promise<void> {
    if (!changes) return;
    const membershipId = this.cls.get('membershipId');
    const granted = membershipId ? await this.membership.permissions(membershipId) : new Set<string>();
    if (!granted.has('crm.credit.approve')) throw customerErrors.creditForbidden();
  }

  @Get()
  list(@Query(filterPipe) query: CustomerListQueryDto): Promise<CustomerListResponse> {
    return this.customers.list(query);
  }

  /** HU-VEN-34: what the customer owes on credit sales, derived from their sales until accounts receivable exists (HU-CON-03). */
  @Get(':id/credit-balance')
  creditBalance(@Param('id', customerIdPipe) id: string): Promise<CustomerCreditBalance> {
    return this.customers.creditBalance(id);
  }

  @Get(':id')
  get(@Param('id', customerIdPipe) id: string): Promise<CustomerSummary> {
    return this.customers.get(id);
  }

  @Post()
  async create(@Body(bodyPipe) body: SaveCustomerDto): Promise<CustomerSummary> {
    await this.requireCreditPermission(body.creditEnabled || body.discountType !== 'NONE');
    return this.customers.create(body);
  }

  @Patch(':id')
  async update(@Param('id', customerIdPipe) id: string, @Body(bodyPipe) body: UpdateCustomerDto): Promise<CustomerSummary> {
    if (body.creditEnabled !== undefined || body.discountType !== undefined || body.discountValue !== undefined) {
      const current = await this.customers.get(id);
      const changes =
        (body.creditEnabled !== undefined && body.creditEnabled !== current.creditEnabled) ||
        (body.discountType !== undefined && body.discountType !== current.discount.type) ||
        (body.discountValue !== undefined && Number(body.discountValue) !== Number(current.discount.value));
      await this.requireCreditPermission(changes);
    }
    return this.customers.update(id, body);
  }
}
