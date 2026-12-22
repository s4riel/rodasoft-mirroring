import { inject, signal } from '@angular/core';
import { ToastService } from '@rodasoft/ui';
import type { Observable } from 'rxjs';
import { problemOf } from '../../core/api-error';
import { contentMessage } from './content-format';
import { WebContentApi } from './web-content-api.service';

/** Loading, saving and deleting of one tab of the content editor. */
export abstract class ContentList<T> {
  protected readonly api = inject(WebContentApi);
  protected readonly toast = inject(ToastService);

  protected readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly T[]>([]);
  protected readonly formOpen = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected abstract load(): Observable<T[]>;

  protected reload(): void {
    this.state.set('loading');
    this.load().subscribe({
      next: (items) => {
        this.items.set(items);
        this.state.set('ready');
      },
      error: (error: unknown) => {
        this.errorMessage.set(contentMessage(problemOf(error)));
        this.state.set('error');
      },
    });
  }

  protected openForm(): void {
    this.submitError.set(null);
    this.saving.set(false);
    this.formOpen.set(true);
  }

  protected send(request: Observable<unknown>, done: string): void {
    this.saving.set(true);
    this.submitError.set(null);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(done);
        this.reload();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.submitError.set(contentMessage(problemOf(error)));
      },
    });
  }

  protected remove(request: Observable<unknown>, done: string): void {
    request.subscribe({
      next: () => {
        this.toast.success(done);
        this.reload();
      },
      error: (error: unknown) => this.toast.danger(contentMessage(problemOf(error))),
    });
  }
}
