import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  BANK_STATEMENT_FILE_MAX_BYTES,
  type BankAccountRow,
  type BankAccountsResponse,
  type BankLedgerResponse,
  type BankMovementDetail,
  type BankMovementFormContext,
  type BankMovementsResponse,
  type StatementDetail,
  type StatementPreview,
  type StatementsResponse,
  type StatementTemplateResponse,
} from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { BankAccountsService } from './bank-accounts.service';
import { BankMovementsService } from './bank-movements.service';
import { BankStatementsService } from './bank-statements.service';
import {
  BankAccountDto,
  BankAccountsQueryDto,
  BankBookQueryDto,
  BankCancelDto,
  BankMovementDto,
  BankMovementsQueryDto,
  StatementsQueryDto,
  StatementTemplateDto,
  StatementUploadDto,
} from './banks.dto';

const accountIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.bankAccountNotFound() });
const movementIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.bankMovementNotFound() });
const statementIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.statementNotFound() });

/** HU-CON-16, 17 · Bank accounts, their book movements, bank movements and the statement import. The reconciliation (HU-CON-04) has its own controller. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class BanksController {
  constructor(
    private readonly accounts: BankAccountsService,
    private readonly movements: BankMovementsService,
    private readonly statements: BankStatementsService,
  ) {}

  // ── Bank accounts ──

  @Get('bank-accounts')
  @RequirePermissions('accounting.banks.view')
  listAccounts(@Query(accountingFilterPipe) query: BankAccountsQueryDto): Promise<BankAccountsResponse> {
    return this.accounts.list(query.includeInactive);
  }

  @Post('bank-accounts')
  @RequirePermissions('accounting.banks.manage')
  createAccount(@Body(accountingBodyPipe) body: BankAccountDto): Promise<BankAccountRow> {
    return this.accounts.create(body);
  }

  @Get('bank-accounts/:id')
  @RequirePermissions('accounting.banks.view')
  getAccount(@Param('id', accountIdPipe) id: string): Promise<BankAccountRow> {
    return this.accounts.detail(id);
  }

  @Patch('bank-accounts/:id')
  @RequirePermissions('accounting.banks.manage')
  updateAccount(@Param('id', accountIdPipe) id: string, @Body(accountingBodyPipe) body: BankAccountDto): Promise<BankAccountRow> {
    return this.accounts.update(id, body);
  }

  @Post('bank-accounts/:id/deactivate')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.manage')
  deactivateAccount(@Param('id', accountIdPipe) id: string): Promise<BankAccountRow> {
    return this.accounts.setStatus(id, 'INACTIVE');
  }

  @Post('bank-accounts/:id/activate')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.manage')
  activateAccount(@Param('id', accountIdPipe) id: string): Promise<BankAccountRow> {
    return this.accounts.setStatus(id, 'ACTIVE');
  }

  @Get('bank-accounts/:id/movements')
  @RequirePermissions('accounting.banks.view')
  accountMovements(@Param('id', accountIdPipe) id: string, @Query(accountingFilterPipe) query: BankBookQueryDto): Promise<BankLedgerResponse> {
    return this.accounts.ledger(id, query.from, query.to);
  }

  @Get('bank-accounts/:id/statement-template')
  @RequirePermissions('accounting.banks.view')
  async getTemplate(@Param('id', accountIdPipe) id: string): Promise<StatementTemplateResponse> {
    return { template: await this.accounts.getTemplate(id) };
  }

  @Put('bank-accounts/:id/statement-template')
  @RequirePermissions('accounting.banks.manage')
  async setTemplate(@Param('id', accountIdPipe) id: string, @Body(accountingBodyPipe) body: StatementTemplateDto): Promise<StatementTemplateResponse> {
    return { template: await this.accounts.setTemplate(id, body.template) };
  }

  // ── Bank movements ──

  @Get('bank-movements/form-context')
  @RequirePermissions('accounting.banks.manage')
  formContext(): Promise<BankMovementFormContext> {
    return this.movements.formContext();
  }

  @Get('bank-movements')
  @RequirePermissions('accounting.banks.view')
  listMovements(@Query(accountingFilterPipe) query: BankMovementsQueryDto): Promise<BankMovementsResponse> {
    return this.movements.list(query);
  }

  @Post('bank-movements')
  @RequirePermissions('accounting.banks.manage')
  createMovement(@Body(accountingBodyPipe) body: BankMovementDto): Promise<BankMovementDetail> {
    return this.movements.create(body);
  }

  @Get('bank-movements/:id')
  @RequirePermissions('accounting.banks.view')
  getMovement(@Param('id', movementIdPipe) id: string): Promise<BankMovementDetail> {
    return this.movements.detail(id);
  }

  @Post('bank-movements/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('accounting.banks.manage')
  cancelMovement(@Param('id', movementIdPipe) id: string, @Body(accountingBodyPipe) body: BankCancelDto): Promise<BankMovementDetail> {
    return this.movements.cancel(id, body);
  }

  // ── Statements ──

  @Post('bank-statements/preview')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('accounting.banks.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: BANK_STATEMENT_FILE_MAX_BYTES, files: 1 } }))
  previewStatement(@UploadedFile() file: { buffer: Buffer; size: number; originalname: string } | undefined, @Body(accountingBodyPipe) body: StatementUploadDto): Promise<StatementPreview> {
    return this.statements.preview(file, body);
  }

  @Post('bank-statements')
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('accounting.banks.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: BANK_STATEMENT_FILE_MAX_BYTES, files: 1 } }))
  importStatement(@UploadedFile() file: { buffer: Buffer; size: number; originalname: string } | undefined, @Body(accountingBodyPipe) body: StatementUploadDto): Promise<StatementDetail> {
    return this.statements.commit(file, body);
  }

  @Get('bank-statements')
  @RequirePermissions('accounting.banks.view')
  listStatements(@Query(accountingFilterPipe) query: StatementsQueryDto): Promise<StatementsResponse> {
    return this.statements.list(query.bankAccountId);
  }

  @Get('bank-statements/:id')
  @RequirePermissions('accounting.banks.view')
  getStatement(@Param('id', statementIdPipe) id: string): Promise<StatementDetail> {
    return this.statements.detail(id);
  }

  @Delete('bank-statements/:id')
  @HttpCode(204)
  @RequirePermissions('accounting.banks.manage')
  removeStatement(@Param('id', statementIdPipe) id: string): Promise<void> {
    return this.statements.remove(id);
  }
}
