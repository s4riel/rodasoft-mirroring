import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { SettingsUserItem, TemporaryPasswordResult } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { membershipIdPipe, settingsBodyPipe } from '../settings-validation';
import { ApproveUserDto, UpdateMembershipDto } from '../settings.dto';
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
    const known = status === 'ACTIVE' || status === 'PENDING' || status === 'REJECTED' || status === 'INACTIVE' ? status : undefined;
    return this.users.list({ status: known, roleId: roleId || undefined, branchId: branchId || undefined, q });
  }

  /** People waiting for approval: the badge of the Usuarios tab. Declared before `:id` routes so it is not read as an id. */
  @Get('pending-count')
  @RequirePermissions('settings.users.view')
  pendingCount(): Promise<{ count: number }> {
    return this.users.pendingCount();
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  approve(@Param('id', membershipIdPipe) id: string, @Body(settingsBodyPipe) body: ApproveUserDto): Promise<SettingsUserItem> {
    return this.users.approve(id, body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  reject(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.reject(id);
  }

  /** Removes a rejected request so the person may ask again. */
  @Delete(':id/request')
  @HttpCode(204)
  @RequirePermissions('settings.users.manage')
  removeRequest(@Param('id', membershipIdPipe) id: string): Promise<void> {
    return this.users.removeRequest(id);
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

  @Post(':id/sessions/revoke')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  revokeSessions(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.revokeSessions(id);
  }

  /** Lets an e-mail locked by failed attempts try again (HU-BC-13). */
  @Post(':id/unlock')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  unlock(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.unlock(id);
  }

  /** A temporary password for another administrator: shown once. Needs both permissions (it can take over an administrator's account). */
  @Post(':id/password')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage', 'settings.roles.manage')
  setTemporaryPassword(@Param('id', membershipIdPipe) id: string): Promise<TemporaryPasswordResult> {
    return this.users.setTemporaryPassword(id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequirePermissions('settings.users.manage')
  reactivate(@Param('id', membershipIdPipe) id: string): Promise<SettingsUserItem> {
    return this.users.reactivate(id);
  }
}
