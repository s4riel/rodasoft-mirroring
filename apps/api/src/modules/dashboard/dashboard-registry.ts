import { Injectable } from '@nestjs/common';
import type { DashboardProvider } from './dashboard.types';

/** The providers the owner modules registered, in registration order. Each registers itself from its constructor. */
@Injectable()
export class DashboardProviderRegistry {
  private readonly providers: DashboardProvider[] = [];

  register(provider: DashboardProvider): void {
    if (this.providers.some((p) => p.key === provider.key)) throw new Error(`Dashboard provider "${provider.key}" is registered twice`);
    this.providers.push(provider);
  }

  all(): readonly DashboardProvider[] {
    return this.providers;
  }
}
