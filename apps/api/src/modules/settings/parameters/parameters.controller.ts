import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ParametersResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { settingsBodyPipe } from '../settings-validation';
import { UpdateParametersDto } from '../settings.dto';
import { ParametersService } from './parameters.service';

/** "Parámetros" · the generic editor over the company settings. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/parameters')
export class ParametersController {
  constructor(private readonly parameters: ParametersService) {}

  @Get()
  @RequirePermissions('settings.company.edit')
  list(): Promise<ParametersResponse> {
    return this.parameters.list();
  }

  @Patch()
  @RequirePermissions('settings.company.edit')
  update(@Body(settingsBodyPipe) body: UpdateParametersDto): Promise<ParametersResponse> {
    return this.parameters.update(body);
  }
}
