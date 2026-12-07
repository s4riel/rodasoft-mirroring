import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { InvitationLookup } from '@rodasoft/domain';
import { Public } from '../../auth/decorators';
import { AcceptInvitationDto } from '../settings.dto';
import { settingsBodyPipe } from '../settings-validation';
import { InvitationsService } from './invitations.service';

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*\d).{10,200}$/;

/** HU-CFG-02 · The two public calls behind `/accept-invitation`: who the link is for, and accepting it. */
@ApiTags('auth')
@Public()
@Controller('auth')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  @Get('invitations/:token')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  lookup(@Param('token') token: string): Promise<InvitationLookup> {
    return this.invitations.lookup(token);
  }

  @Post('accept-invitation')
  @HttpCode(204)
  @Throttle({ default: { limit: 8, ttl: 60_000 } })
  async accept(@Body(settingsBodyPipe) body: AcceptInvitationDto): Promise<void> {
    if (body.password !== undefined && !PASSWORD_RULE.test(body.password)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Password must be at least 10 characters, with letters and numbers' });
    }
    await this.invitations.accept(body.token, body.password);
  }
}
