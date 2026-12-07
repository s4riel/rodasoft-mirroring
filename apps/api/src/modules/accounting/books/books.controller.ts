import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { LedgerResponse, TrialBalanceResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingFilterPipe } from '../accounting-validation';
import { BooksExportService } from './books-export.service';
import type { BookFile } from './book-pdf';
import { LedgerExportQueryDto, LedgerQueryDto, TrialBalanceExportQueryDto, TrialBalanceQueryDto } from './books.dto';
import { LedgerService } from './ledger.service';
import { TrialBalanceService } from './trial-balance.service';

/** HU-CON-05, 18 · The general ledger and the trial balance, with their legal Excel / PDF files. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class BooksController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly trialBalance: TrialBalanceService,
    private readonly exporter: BooksExportService,
  ) {}

  @Get('ledger')
  @RequirePermissions('accounting.reports.view')
  getLedger(@Query(accountingFilterPipe) query: LedgerQueryDto): Promise<LedgerResponse> {
    return this.ledger.get(query);
  }

  @Get('ledger/export')
  @RequirePermissions('accounting.reports.view')
  async exportLedger(@Query(accountingFilterPipe) query: LedgerExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    return this.file(res, await this.exporter.exportLedger(filters, format));
  }

  @Get('trial-balance')
  @RequirePermissions('accounting.reports.view')
  getTrialBalance(@Query(accountingFilterPipe) query: TrialBalanceQueryDto): Promise<TrialBalanceResponse> {
    return this.trialBalance.get(query);
  }

  @Get('trial-balance/export')
  @RequirePermissions('accounting.reports.view')
  async exportTrialBalance(@Query(accountingFilterPipe) query: TrialBalanceExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    return this.file(res, await this.exporter.exportTrialBalance(filters, format));
  }

  private file(res: Response, file: BookFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
