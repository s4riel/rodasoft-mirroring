import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { PermissionGroup, RoleItem } from '@rodasoft/domain';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { roleIdPipe, settingsBodyPipe } from '../settings-validation';
import { SaveRoleDto, SetRolePermissionsDto, UpdateRoleDto } from '../settings.dto';
import { RolesService } from './roles.service';

/** HU-CFG-02 · Roles and the permission matrix. Listing is also open to whoever manages users, who picks a role when inviting. */
@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @RequirePermissions('settings.roles.manage')
  catalog(): PermissionGroup[] {
    return this.roles.catalog();
  }

  @Get('roles')
  @RequireAnyPermission('settings.roles.manage', 'settings.users.view', 'settings.users.manage')
  list(): Promise<RoleItem[]> {
    return this.roles.list();
  }

  @Post('roles')
  @RequirePermissions('settings.roles.manage')
  create(@Body(settingsBodyPipe) body: SaveRoleDto): Promise<RoleItem> {
    return this.roles.create(body);
  }

  @Patch('roles/:id')
  @RequirePermissions('settings.roles.manage')
  update(@Param('id', roleIdPipe) id: string, @Body(settingsBodyPipe) body: UpdateRoleDto): Promise<RoleItem> {
    return this.roles.update(id, body);
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('settings.roles.manage')
  setPermissions(@Param('id', roleIdPipe) id: string, @Body(settingsBodyPipe) body: SetRolePermissionsDto): Promise<RoleItem> {
    return this.roles.setPermissions(id, body.permissions);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermissions('settings.roles.manage')
  async remove(@Param('id', roleIdPipe) id: string): Promise<void> {
    await this.roles.remove(id);
  }
}
