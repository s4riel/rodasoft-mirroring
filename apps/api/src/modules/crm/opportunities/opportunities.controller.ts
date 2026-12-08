import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { OpportunityBoard, OpportunityDetail } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { crmBodyPipe, crmFilterPipe, opportunityIdPipe } from '../crm-validation';
import { ChangeStageDto, OpportunityBoardQueryDto, ReopenDto, SaveOpportunityDto } from './opportunities.dto';
import { OpportunitiesExportService } from './opportunities-export.service';
import { OpportunitiesService } from './opportunities.service';

/** HU-CRM-02, 09 · The opportunities board, the detail and the form. */
@ApiTags('crm')
@ApiBearerAuth()
@Controller('crm/opportunities')
export class OpportunitiesController {
  constructor(
    private readonly opportunities: OpportunitiesService,
    private readonly exporter: OpportunitiesExportService,
  ) {}

  @Get('board')
  @RequirePermissions('crm.opportunities.view')
  board(@Query(crmFilterPipe) query: OpportunityBoardQueryDto): Promise<OpportunityBoard> {
    return this.opportunities.board(query);
  }

  @Get('export')
  @RequirePermissions('crm.opportunities.view')
  async export(@Query(crmFilterPipe) query: OpportunityBoardQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.exporter.export(query);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  @Get(':id')
  @RequirePermissions('crm.opportunities.view')
  get(@Param('id', opportunityIdPipe) id: string): Promise<OpportunityDetail> {
    return this.opportunities.get(id);
  }

  @Post()
  @RequirePermissions('crm.opportunities.manage')
  create(@Body(crmBodyPipe) body: SaveOpportunityDto): Promise<OpportunityDetail> {
    return this.opportunities.create(body);
  }

  @Patch(':id')
  @RequirePermissions('crm.opportunities.manage')
  update(@Param('id', opportunityIdPipe) id: string, @Body(crmBodyPipe) body: SaveOpportunityDto): Promise<OpportunityDetail> {
    return this.opportunities.update(id, body);
  }

  @Post(':id/stage')
  @HttpCode(200)
  @RequirePermissions('crm.opportunities.manage')
  changeStage(@Param('id', opportunityIdPipe) id: string, @Body(crmBodyPipe) body: ChangeStageDto): Promise<OpportunityDetail> {
    return this.opportunities.changeStage(id, body);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('crm.opportunities.manage')
  reopen(@Param('id', opportunityIdPipe) id: string, @Body(crmBodyPipe) body: ReopenDto): Promise<OpportunityDetail> {
    return this.opportunities.reopen(id, body.expectedUpdatedAt);
  }
}
