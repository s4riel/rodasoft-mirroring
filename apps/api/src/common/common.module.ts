import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AccountingPeriodGuard } from './accounting/accounting-period.guard';
import { AuditService } from './audit/audit.service';
import { CacheService } from './cache/cache.service';
import { OutboxService } from './outbox/outbox.service';
import { PrismaService } from './prisma/prisma.service';
import { redisProvider, RedisLifecycle, REDIS } from './redis/redis.provider';
import { SecretsService } from './security/secrets.service';
import { SettingsService } from './settings/settings.service';
import { SiatGatewayFactory } from './siat/siat-gateway.factory';
import { VatPeriodGuard } from './siat/vat-period.guard';
import { TimingInterceptor } from './timing/timing.interceptor';

@Global()
@Module({
  providers: [PrismaService, CacheService, redisProvider, RedisLifecycle, SecretsService, AuditService, OutboxService, SettingsService, SiatGatewayFactory, VatPeriodGuard, AccountingPeriodGuard, { provide: APP_INTERCEPTOR, useClass: TimingInterceptor }],
  exports: [PrismaService, CacheService, REDIS, SecretsService, AuditService, OutboxService, SettingsService, SiatGatewayFactory, VatPeriodGuard, AccountingPeriodGuard],
})
export class CommonModule {}
