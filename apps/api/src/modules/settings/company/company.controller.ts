import { Body, Controller, Get, Patch, Put, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { SettingsCompany } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { settingsBodyPipe } from '../settings-validation';
import { UpdateCompanyDto } from '../settings.dto';
import { CompanyService } from './company.service';

const LOGO_MAX_BYTES = 5 * 1024 * 1024;

/** HU-CFG-01 · Company data and logo. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/company')
export class CompanyController {
  constructor(private readonly company: CompanyService) {}

  @Get()
  @RequirePermissions('settings.company.view')
  get(): Promise<SettingsCompany> {
    return this.company.get();
  }

  @Patch()
  @RequirePermissions('settings.company.edit')
  update(@Body(settingsBodyPipe) body: UpdateCompanyDto): Promise<SettingsCompany> {
    return this.company.update(body);
  }

  @Put('logo')
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('settings.company.edit')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: LOGO_MAX_BYTES + 1, files: 1 } }))
  setLogo(@UploadedFile() file: { buffer: Buffer } | undefined): Promise<SettingsCompany> {
    return this.company.setLogo(file);
  }

  @Get('logo')
  @RequirePermissions('settings.company.view')
  async logo(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const logo = await this.company.logo();
    res.setHeader('Content-Type', logo.contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(logo.content);
  }
}
