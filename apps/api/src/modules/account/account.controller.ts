import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AccountProfile, AccountSession } from '@rodasoft/domain';
import { CurrentUser } from '../auth/decorators';
import type { JwtUser } from '../auth/jwt.strategy';
import { AccountService } from './account.service';
import { accountBodyPipe, ChangePasswordDto, UpdateAccountDto } from './account.dto';
import { accountErrors } from './account.errors';

/** HU-BC-11, 12 · "Mi cuenta": own data only, so any signed-in user may call it (no `@RequirePermissions`). */
@ApiTags('account')
@ApiBearerAuth()
@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get()
  get(@CurrentUser() me: JwtUser): Promise<AccountProfile> {
    return this.account.get(me);
  }

  @Patch()
  update(@CurrentUser() me: JwtUser, @Body(accountBodyPipe) body: UpdateAccountDto): Promise<AccountProfile> {
    return this.account.updateName(me, body.name);
  }

  @Post('password')
  @HttpCode(204)
  changePassword(@CurrentUser() me: JwtUser, @Body(accountBodyPipe) body: ChangePasswordDto): Promise<void> {
    return this.account.changePassword(me, body.currentPassword, body.newPassword);
  }

  @Get('sessions')
  sessions(@CurrentUser() me: JwtUser): Promise<AccountSession[]> {
    return this.account.sessions(me);
  }

  @Delete('sessions/:familyId')
  @HttpCode(204)
  revokeSession(@CurrentUser() me: JwtUser, @Param('familyId', new ParseUUIDPipe({ exceptionFactory: () => accountErrors.sessionNotFound() })) familyId: string): Promise<void> {
    return this.account.revokeSession(me, familyId);
  }

  @Delete('sessions')
  @HttpCode(204)
  revokeOthers(@CurrentUser() me: JwtUser): Promise<void> {
    return this.account.revokeOtherSessions(me);
  }
}
