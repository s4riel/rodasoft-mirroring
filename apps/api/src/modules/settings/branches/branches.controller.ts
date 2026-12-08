import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { BranchItem } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { branchIdPipe, settingsBodyPipe } from '../settings-validation';
import { SaveBranchDto, UpdateBranchDto } from '../settings.dto';
import { BranchesService } from './branches.service';

/** HU-CFG-01 · Branches. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @RequirePermissions('settings.branches.manage')
  list(): Promise<BranchItem[]> {
    return this.branches.list();
  }

  @Post()
  @RequirePermissions('settings.branches.manage')
  create(@Body(settingsBodyPipe) body: SaveBranchDto): Promise<BranchItem> {
    return this.branches.create(body);
  }

  @Patch(':id')
  @RequirePermissions('settings.branches.manage')
  update(@Param('id', branchIdPipe) id: string, @Body(settingsBodyPipe) body: UpdateBranchDto): Promise<BranchItem> {
    return this.branches.update(id, body);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermissions('settings.branches.manage')
  deactivate(@Param('id', branchIdPipe) id: string): Promise<BranchItem> {
    return this.branches.deactivate(id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequirePermissions('settings.branches.manage')
  reactivate(@Param('id', branchIdPipe) id: string): Promise<BranchItem> {
    return this.branches.reactivate(id);
  }
}
