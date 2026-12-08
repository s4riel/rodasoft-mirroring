import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { IntegrationsSummary, MailSettingsView, MailTestResult } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { settingsBodyPipe } from '../settings-validation';
import { MailTestDto, SaveMailSettingsDto } from '../settings.dto';
import { IntegrationsService } from './integrations.service';

/** HU-CFG-05 · "Integraciones": status of SIAT, e-mail, WhatsApp and the payment gateway, and the e-mail configuration. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Get()
  @RequirePermissions('settings.integrations.manage')
  summary(): Promise<IntegrationsSummary> {
    return this.integrations.summary();
  }

  @Put('mail')
  @RequirePermissions('settings.integrations.manage')
  saveMail(@Body(settingsBodyPipe) body: SaveMailSettingsDto): Promise<MailSettingsView> {
    return this.integrations.saveMail(body);
  }

  @Post('mail/disable')
  @HttpCode(200)
  @RequirePermissions('settings.integrations.manage')
  disableMail(): Promise<MailSettingsView> {
    return this.integrations.disableMail();
  }

  @Post('mail/test')
  @HttpCode(202)
  @RequirePermissions('settings.integrations.manage')
  testMail(@Body(settingsBodyPipe) body: MailTestDto): Promise<MailTestResult> {
    return this.integrations.requestTest(body.to);
  }
}
