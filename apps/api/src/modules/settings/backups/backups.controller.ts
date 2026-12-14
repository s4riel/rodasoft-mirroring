import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BackupDownload, BackupsSummary, BackupView } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { BackupsService } from './backups.service';

/** HU-CFG-07 · "Datos": the full-database backups. Seeing the list is for management; running and downloading is for the administrator. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/backups')
export class BackupsController {
  constructor(private readonly backups: BackupsService) {}

  @Get()
  @RequirePermissions('settings.backups.view')
  summary(): Promise<BackupsSummary> {
    return this.backups.summary();
  }

  @Post('run')
  @HttpCode(202)
  @RequirePermissions('settings.backups.manage')
  run(): Promise<BackupView> {
    return this.backups.run();
  }

  @Get(':id/download')
  @RequirePermissions('settings.backups.manage')
  download(@Param('id', ParseUUIDPipe) id: string): Promise<BackupDownload> {
    return this.backups.download(id);
  }

  /** Development only (local driver): the API streams the dump. In production the signed bucket URL is used instead. */
  @Get(':id/file')
  @RequirePermissions('settings.backups.manage')
  async file(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.backups.file(id);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    return new StreamableFile(file.stream, { length: file.size });
  }
}
