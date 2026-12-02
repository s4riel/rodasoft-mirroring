import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { CrmSegmentItem, CrmSegmentListResponse, SegmentMember, SegmentPreview } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { crmBodyPipe, crmFilterPipe, segmentIdPipe } from '../crm-validation';
import { PreviewSegmentDto, SaveSegmentDto, SegmentExportQueryDto, SegmentListQueryDto } from './segments.dto';
import { SegmentsExportService } from './segments-export.service';
import { SegmentsService } from './segments.service';

/** HU-CRM-04, 11 · Customer segments and their export. */
@ApiTags('crm')
@ApiBearerAuth()
@Controller('crm/segments')
@RequirePermissions('crm.segments.manage')
export class SegmentsController {
  constructor(
    private readonly segments: SegmentsService,
    private readonly exporter: SegmentsExportService,
  ) {}

  @Get()
  list(@Query(crmFilterPipe) query: SegmentListQueryDto): Promise<CrmSegmentListResponse> {
    return this.segments.list(query);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body(crmBodyPipe) body: PreviewSegmentDto): Promise<SegmentPreview> {
    return this.segments.preview(body.rules);
  }

  @Get(':id')
  get(@Param('id', segmentIdPipe) id: string): Promise<CrmSegmentItem> {
    return this.segments.get(id);
  }

  @Get(':id/members')
  async members(@Param('id', segmentIdPipe) id: string): Promise<SegmentMember[]> {
    return (await this.segments.members(id)).members;
  }

  @Get(':id/export')
  async export(@Param('id', segmentIdPipe) id: string, @Query(crmFilterPipe) query: SegmentExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.exporter.export(id, query.format);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  @Post()
  create(@Body(crmBodyPipe) body: SaveSegmentDto): Promise<CrmSegmentItem> {
    return this.segments.create(body);
  }

  @Patch(':id')
  update(@Param('id', segmentIdPipe) id: string, @Body(crmBodyPipe) body: SaveSegmentDto): Promise<CrmSegmentItem> {
    return this.segments.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', segmentIdPipe) id: string): Promise<void> {
    await this.segments.remove(id);
  }
}
