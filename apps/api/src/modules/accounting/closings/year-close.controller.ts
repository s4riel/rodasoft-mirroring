import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { YearCloseDetail, YearOpeningDocument } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import { YearCloseDto, YearOpeningExportQueryDto, YearReopenDto } from './year-close.dto';
import { YearCloseService } from './year-close.service';
import { YearOpeningExportService } from './year-opening-export.service';
import { YearOpeningService } from './year-opening.service';

/** HU-CON-23 · Year-end close: the checklist and the entries it posts, close, reopen, and the opening of the next year. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/year-closings')
export class YearCloseController {
  constructor(
    private readonly closings: YearCloseService,
    private readonly opening: YearOpeningService,
    private readonly exporter: YearOpeningExportService,
  ) {}

  @Get(':fiscalYearId')
  @RequireAnyPermission('accounting.entries.view', 'accounting.closings.manage')
  detail(@Param('fiscalYearId', ParseUUIDPipe) fiscalYearId: string): Promise<YearCloseDetail> {
    return this.closings.detail(fiscalYearId);
  }

  @Post(':fiscalYearId/close')
  @HttpCode(200)
  @RequirePermissions('accounting.closings.manage')
  close(@Param('fiscalYearId', ParseUUIDPipe) fiscalYearId: string, @Body(accountingBodyPipe) body: YearCloseDto): Promise<YearCloseDetail> {
    return this.closings.close(fiscalYearId, body.expectedUpdatedAt, body.confirmInflationAdjustment === true);
  }

  @Post(':fiscalYearId/reopen')
  @HttpCode(200)
  @RequirePermissions('accounting.closings.manage')
  reopen(@Param('fiscalYearId', ParseUUIDPipe) fiscalYearId: string, @Body(accountingBodyPipe) body: YearReopenDto): Promise<YearCloseDetail> {
    return this.closings.reopen(fiscalYearId, body.reason, body.expectedUpdatedAt);
  }

  @Get(':fiscalYearId/opening')
  @RequirePermissions('accounting.entries.view')
  openingDocument(@Param('fiscalYearId', ParseUUIDPipe) fiscalYearId: string): Promise<YearOpeningDocument> {
    return this.opening.forClosedYear(fiscalYearId);
  }

  @Get(':fiscalYearId/opening/export')
  @RequirePermissions('accounting.entries.view')
  async exportOpening(
    @Param('fiscalYearId', ParseUUIDPipe) fiscalYearId: string,
    @Query(accountingFilterPipe) query: YearOpeningExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const file = await this.exporter.export(fiscalYearId, query.format);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
