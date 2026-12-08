import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { OverviewItem, OverviewStatus } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, PageHeaderComponent, SkeletonComponent, StatusPillComponent, type Status } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { settingsMessage } from '../settings-format';

const STATUS: Record<OverviewStatus, { status: Status; label: string }> = {
  COMPLETE: { status: 'success', label: 'Completo' },
  PENDING: { status: 'warning', label: 'Pendiente' },
  ATTENTION: { status: 'danger', label: 'Requiere atención' },
};

/** Readiness checklist of the company: what is set up and what is missing, each item linking to the screen that owns it. */
@Component({
  selector: 'rs-settings-overview-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, PageHeaderComponent, RouterLink, SkeletonComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './overview.page.html',
  styleUrl: '../settings-list.scss',
})
export class OverviewPage {
  private readonly api = inject(SettingsApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Resumen' }];
  protected readonly skeletonRows = Array.from({ length: 5 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly OverviewItem[]>([]);
  protected readonly pending = computed(() => this.items().filter((item) => item.status !== 'COMPLETE').length);

  constructor() {
    this.reload();
  }

  protected pill(item: OverviewItem) {
    return STATUS[item.status];
  }

  protected reload() {
    this.state.set('loading');
    this.api.overview().subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }
}
