import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { SettingsUserItem } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { membershipIdPipe, settingsBodyPipe } from '../settings-validation';
import { InviteUserDto, UpdateMembershipDto } from '../settings.dto';
import { UsersService } from './users.service';

/** HU-CFG-02 · Users. Reading needs `settings.users.view`; every change needs `settings.users.manage`. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings/users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('settings.users.view')
  list(@Query('status') status?: string, @Query('roleId') roleId?: string, @Query('branchId') branchId?: string, @Query('q') q?: string): Promise<SettingsUserItem[]> {
    const known = status === 'ACTIVE' || status === 'INVITED' || status === 'INACTIVE' ? status : undefined;
    return this.users.list({ status: known, roleId: roleId || undefined, branchId: branchId || undefined, q });
  }

  @Post('invitations')
  @RequirePermissions('settings.users.manage')
  invite(@Body(settingsBodyPipe) body: InviteUserDto): Promise<SettingsUserItem> {
    return this.users.invite(body);
  }

  @Post(':id/resend-invitation')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  resend(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.resend(id);
  }

  @Patch(':id')
  @RequirePermissions('settings.users.manage')
  update(@Param('id', membershipIdPipe) id: string, @Body(settingsBodyPipe) body: UpdateMembershipDto): Promise<SettingsUserItem> {
    return this.users.update(id, body);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  deactivate(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.deactivate(id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  reactivate(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.reactivate(id);
  }
}
