import { TestBed } from '@angular/core/testing';
import { ToastService } from '@rodasoft/ui';

/**
 * Text of the toasts raised so far (heading and message of each one). The shell renders the only `<rs-toast-outlet>`,
 * so a page under test does not draw its toasts: specs read them from the shared `ToastService` queue instead.
 */
export function toastText(): string {
  return TestBed.inject(ToastService)
    .toasts()
    .map((toast) => [toast.heading, toast.message].filter(Boolean).join(' '))
    .join('\n');
}
