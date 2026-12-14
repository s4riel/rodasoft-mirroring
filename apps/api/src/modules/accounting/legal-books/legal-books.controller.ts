import { Controller, Logger, Get, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { LEGAL_BOOK_URL_NAMES, LEGAL_BOOKS, type LegalBooksResponse } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingErrors } from '../accounting.errors';
import { accountingFilterPipe } from '../accounting-validation';
import { LegalBookExportQueryDto, LegalBooksQueryDto } from './legal-books.dto';
import { LegalBooksService } from './legal-books.service';

/** HU-CON-22 · The legal books for the notary: the history with the suggested folios, and the numbered PDF of each book. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/legal-books')
export class LegalBooksController {
  private readonly logger = new Logger(LegalBooksController.name);

  constructor(private readonly books: LegalBooksService) {}

  @Get()
  @RequirePermissions('accounting.legalBooks.export')
  list(@Query(accountingFilterPipe) query: LegalBooksQueryDto): Promise<LegalBooksResponse> {
    return this.books.list(query.fiscalYearId);
  }

  /** The PDF is written onto the response page by page (see `LegalBooksService.stream`). */
  @Get(':book/export')
  @RequirePermissions('accounting.legalBooks.export')
  async export(@Param('book') book: string, @Query(accountingFilterPipe) query: LegalBookExportQueryDto, @Res() res: Response): Promise<void> {
    const kind = LEGAL_BOOKS.find((candidate) => LEGAL_BOOK_URL_NAMES[candidate] === book);
    if (!kind) throw accountingErrors.legalBookUnknown();
    try {
      await this.books.stream(kind, query, res, (filename) => {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
      });
    } catch (error) {
      // once the first bytes are out the response cannot become a JSON error: drop the connection (the client sees a failed download) and keep the log
      if (!res.headersSent) throw error;
      this.logger.error(`Legal book export failed mid-stream: ${(error as Error).message}`);
      res.destroy();
    }
  }
}
