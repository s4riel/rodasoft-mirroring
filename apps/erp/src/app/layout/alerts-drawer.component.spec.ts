import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { PendingTask } from '@rodasoft/domain';
import { AlertsStore, type AlertsState } from '../core/alerts.store';
import { AlertsDrawerComponent } from './alerts-drawer.component';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function render(state: AlertsState, tasks: PendingTask[]) {
  const refresh = jest.fn();
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '**', children: [] }]), { provide: AlertsStore, useValue: { tasks: signal(tasks), state: signal(state), refresh } }],
  });
  const fixture = TestBed.createComponent(AlertsDrawerComponent);
  fixture.componentRef.setInput('open', true);
  return { fixture, refresh };
}

describe('AlertsDrawerComponent (HU-BC-08)', () => {
  it('lists the tasks with their count and link', async () => {
    const { fixture } = render('ready', [{ key: 'approvals', label: 'Aprobaciones pendientes', count: 4, severity: 'warning', href: '/sales/approvals' }]);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(text(el)).toContain('Alertas y tareas');
    expect(text(el)).toContain('Aprobaciones pendientes');
    expect(el.querySelector('[data-testid=task-approvals]')?.getAttribute('href')).toBe('/sales/approvals');
  });

  it('says "Todo al día" when nothing is pending', async () => {
    const { fixture } = render('ready', []);
    await fixture.whenStable();
    expect(text(fixture.nativeElement)).toContain('Todo al día');
  });

  it('offers a retry when the list could not be loaded', async () => {
    const { fixture, refresh } = render('error', []);
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid=alerts-retry]')?.click();
    expect(refresh).toHaveBeenCalled();
  });

  it('closes when a task is followed', async () => {
    const { fixture } = render('ready', [{ key: 'approvals', label: 'Aprobaciones pendientes', count: 1, severity: 'warning', href: '/sales/approvals' }]);
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('[data-testid=task-approvals]')?.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });
});
