import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { WebOrderPaymentService } from './web-order-payment.service';

const EVERY_MS = 5 * 60_000;

/** Runs the expiry of unpaid web orders in the API, the only writer of reserved stock. Off in tests, which call the service. */
@Injectable()
export class WebOrderExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebOrderExpiryScheduler.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly payments: WebOrderPaymentService) {}

  onModuleInit(): void {
    if (process.env['NODE_ENV'] === 'test') return;
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
    void this.tick();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    try {
      const expired = await this.payments.expireOverdue();
      if (expired > 0) this.logger.log(`Expired ${expired} unpaid web orders`);
    } catch (err) {
      this.logger.error('Could not expire web orders', err as Error);
    }
  }
}
