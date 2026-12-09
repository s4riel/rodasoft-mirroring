import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BankReconciliationDetail, StatementLineVoucherResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { BankReconciliationsService } from './bank-reconciliations.service';
import { AcceptSuggestionsDto, MatchDto, ReconciliationCloseDto, ReconciliationQueryDto, ReconciliationReopenDto, StartReconciliationDto, StatementLineVoucherDto } from './banks.dto';

const accountIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.bankAccountNotFound() });
const groupIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.matchGroupNotFound() });
const lineIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.matchLineNotFound() });

/** HU-CON-04 · Bank reconciliation of one account and month. Reading needs `accounting.banks.view`; every write needs `accounting.banks.reconcile`. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/reconciliations/:bankAccountId/:period')
export class BankReconciliationsController {
  constructor(private readonly reconciliations: BankReconciliationsService) {}

  @Get()
  @RequirePermissions('accounting.banks.view')
  detail(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string): Promise<BankReconciliationDetail> {
    return this.reconciliations.detail(bankAccountId, period);
  }

  @Post('start')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.reconcile')
  start(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string, @Body(accountingBodyPipe) body: StartReconciliationDto): Promise<BankReconciliationDetail> {
    return this.reconciliations.start(bankAccountId, period, body.openingBalance);
  }

  @Post('matches')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.reconcile')
  match(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string, @Body(accountingBodyPipe) body: MatchDto): Promise<BankReconciliationDetail> {
    return this.reconciliations.match(bankAccountId, period, body);
  }

  @Post('matches/accept-suggestions')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.reconcile')
  acceptSuggestions(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string, @Body(accountingBodyPipe) body: AcceptSuggestionsDto): Promise<BankReconciliationDetail> {
    return this.reconciliations.acceptSuggestions(bankAccountId, period, body);
  }

  @Delete('matches/:groupId')
  @RequirePermissions('accounting.banks.reconcile')
  unmatch(
    @Param('bankAccountId', accountIdPipe) bankAccountId: string,
    @Param('period') period: string,
    @Param('groupId', groupIdPipe) groupId: string,
    @Query(accountingFilterPipe) query: ReconciliationQueryDto,
  ): Promise<BankReconciliationDetail> {
    return this.reconciliations.unmatch(bankAccountId, period, groupId, query.expectedUpdatedAt ?? '');
  }

  @Post('close')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.reconcile')
  close(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string, @Body(accountingBodyPipe) body: ReconciliationCloseDto): Promise<BankReconciliationDetail> {
    return this.reconciliations.close(bankAccountId, period, body.expectedUpdatedAt);
  }

  @Post('reopen')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.reconcile')
  reopen(@Param('bankAccountId', accountIdPipe) bankAccountId: string, @Param('period') period: string, @Body(accountingBodyPipe) body: ReconciliationReopenDto): Promise<BankReconciliationDetail> {
    return this.reconciliations.reopen(bankAccountId, period, body.reason, body.expectedUpdatedAt);
  }

  @Post('statement-lines/:lineId/voucher')
  @RequirePermissions('accounting.banks.reconcile', 'accounting.banks.manage')
  createVoucher(
    @Param('bankAccountId', accountIdPipe) bankAccountId: string,
    @Param('period') period: string,
    @Param('lineId', lineIdPipe) lineId: string,
    @Body(accountingBodyPipe) body: StatementLineVoucherDto,
  ): Promise<StatementLineVoucherResponse> {
    return this.reconciliations.createVoucher(bankAccountId, period, lineId, body);
  }
}
