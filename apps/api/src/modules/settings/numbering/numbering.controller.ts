import { Body, Controller, Get, Param, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { NumberingSeries } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { settingsBodyPipe } from '../settings-validation';
import { UpdateNumberingDto } from '../settings.dto';
import { NumberingService } from './numbering.service';

/** HU-CFG-04 · Numbering and series. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/numbering')
export class NumberingController {
  constructor(private readonly numbering: NumberingService) {}

  @Get()
  @RequirePermissions('settings.numbering.manage')
  list(): Promise<NumberingSeries[]> {
    return this.numbering.list();
  }

  @Patch(':key')
  @RequirePermissions('settings.numbering.manage')
  update(@Param('key') key: string, @Body(settingsBodyPipe) body: UpdateNumberingDto): Promise<NumberingSeries> {
    return this.numbering.update(key, body);
  }
}
