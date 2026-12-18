import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TaskListComponent, type TaskListItem } from './task-list.component';

const items: TaskListItem[] = [
  { key: 'rejected', label: 'Facturas rechazadas', count: 3, severity: 'danger', href: '/invoicing', icon: 'invoice' },
  { key: 'review', label: 'Turnos por revisar', count: 0, severity: 'warning', href: '/sales/cash-register/history' },
  { key: 'close', label: 'Cierre del mes', count: 0, severity: 'info', href: '/accounting/closings', badgeText: 'Abierto', status: 'info', detail: 'Período 2026-12' },
];

describe('TaskListComponent', () => {
  async function render(list: readonly TaskListItem[], emptyText = '') {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: '**', children: [] }])] });
    const fixture = TestBed.createComponent(TaskListComponent);
    fixture.componentRef.setInput('items', list);
    fixture.componentRef.setInput('label', 'Tareas de hoy');
    fixture.componentRef.setInput('emptyText', emptyText);
    await fixture.whenStable();
    return fixture;
  }

  it('draws a link per task with its label and its count in the color of its severity', async () => {
    const fixture = await render(items);
    const root: HTMLElement = fixture.nativeElement;
    const rows = root.querySelectorAll<HTMLAnchorElement>('a.row');
    expect(root.querySelector('ul')?.getAttribute('aria-label')).toBe('Tareas de hoy');
    expect(rows).toHaveLength(3);
    expect(rows[0].getAttribute('href')).toBe('/invoicing');
    expect(rows[0].textContent).toContain('Facturas rechazadas');
    expect(rows[0].querySelector('rs-status-pill')?.getAttribute('data-status')).toBe('danger');
    expect(rows[0].querySelector('rs-status-pill')?.textContent?.trim()).toBe('3');
  });

  it('shows a green pill for a zero count and the text and status a task brings', async () => {
    const root: HTMLElement = (await render(items)).nativeElement;
    const pills = root.querySelectorAll('rs-status-pill');
    expect(pills[1].getAttribute('data-status')).toBe('success');
    expect(pills[2].textContent?.trim()).toBe('Abierto');
    expect(pills[2].getAttribute('data-status')).toBe('info');
    expect(root.textContent).toContain('Período 2026-12');
  });

  it('says it is all up to date instead of drawing an empty list', async () => {
    const root: HTMLElement = (await render([], 'Todo al día')).nativeElement;
    expect(root.querySelector('ul')).toBeNull();
    expect(root.querySelector('[role="status"]')?.textContent).toContain('Todo al día');
  });

  it('emits the key of the task that was followed', async () => {
    const fixture = await render(items);
    const followed: string[] = [];
    fixture.componentInstance.itemClick.subscribe((key) => followed.push(key));
    (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a.row')[1].click();
    expect(followed).toEqual(['review']);
  });
});
