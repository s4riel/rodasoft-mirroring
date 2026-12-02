import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { TRANSFER_FILE_MAX_BYTES, type AccountItem, type AccountingChartInfo, type ChartImportSummary } from '@rodasoft/domain';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { accountIdPipe, accountingBodyPipe, accountingFilterPipe, toBoolean } from '../accounting-validation';
import { AccountListQueryDto, SaveAccountDto, UpdateAccountDto } from './accounts.dto';
import { AccountsService } from './accounts.service';
import { AccountsImportService, type ExportedFile } from './accounts-import.service';

class ImportQueryDto {
  /** Defaults to a dry run: writing the chart is always asked for explicitly. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  dryRun?: boolean;
}

/** HU-CON-01, 07 · The chart of accounts: tree, form rules, deactivation, Excel import and export. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/accounts')
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly importer: AccountsImportService,
  ) {}

  @Get()
  @RequireAnyPermission('accounting.accounts.view', 'accounting.entries.view')
  list(@Query(accountingFilterPipe) query: AccountListQueryDto): Promise<AccountItem[]> {
    return this.accounts.list(query);
  }

  @Get('info')
  @RequireAnyPermission('accounting.accounts.view', 'accounting.entries.view')
  info(): Promise<AccountingChartInfo> {
    return this.accounts.info();
  }

  @Get('export')
  @RequirePermissions('accounting.accounts.view')
  async export(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.importer.export());
  }

  @Get('import-template')
  @RequirePermissions('accounting.accounts.manage')
  async importTemplate(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.importer.template());
  }

  @Post('import')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('accounting.accounts.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: TRANSFER_FILE_MAX_BYTES, files: 1 } }))
  import(
    @UploadedFile() file: { buffer: Buffer; size: number; originalname: string } | undefined,
    @Query(accountingFilterPipe) query: ImportQueryDto,
  ): Promise<ChartImportSummary> {
    return query.dryRun === false ? this.importer.commit(file) : this.importer.dryRun(file);
  }

  @Get(':id')
  @RequireAnyPermission('accounting.accounts.view', 'accounting.entries.view')
  get(@Param('id', accountIdPipe) id: string): Promise<AccountItem> {
    return this.accounts.get(id);
  }

  @Post()
  @RequirePermissions('accounting.accounts.manage')
  create(@Body(accountingBodyPipe) body: SaveAccountDto): Promise<AccountItem> {
    return this.accounts.create(body);
  }

  @Patch(':id')
  @RequirePermissions('accounting.accounts.manage')
  update(@Param('id', accountIdPipe) id: string, @Body(accountingBodyPipe) body: UpdateAccountDto): Promise<AccountItem> {
    return this.accounts.update(id, body);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermissions('accounting.accounts.manage')
  deactivate(@Param('id', accountIdPipe) id: string): Promise<AccountItem> {
    return this.accounts.deactivate(id);
  }

  @Post(':id/activate')
  @HttpCode(200)
  @RequirePermissions('accounting.accounts.manage')
  activate(@Param('id', accountIdPipe) id: string): Promise<AccountItem> {
    return this.accounts.activate(id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('accounting.accounts.manage')
  async remove(@Param('id', accountIdPipe) id: string): Promise<void> {
    await this.accounts.remove(id);
  }

  private file(res: Response, file: ExportedFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
