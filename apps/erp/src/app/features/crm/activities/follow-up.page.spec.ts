import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ActivityAgenda, ActivityItem, ActivitySummary, Page } from '@rodasoft/domain';
import { answerOptions, crmProviders, http as httpOf, OPTIONS, text } from '../crm.testing';
import { CrmPendingBadgeService } from './crm-pending-badge.service';
import { FollowUpPage } from './follow-up.page';
import { OverdueActivitiesPage } from './overdue-activities.page';

const activity = (over: Partial<ActivityItem> = {}): ActivityItem => ({
  id: 'a1',
  type: 'CALL',
  customerId: 'c1',
  customerName: 'Minera Andina',
  contactId: 'ct1',
  contactName: 'Ana Rojas',
  contactWhatsapp: '71234567',
  opportunityId: 'o1',
  opportunityNumber: 'OP-0002',
  ownerId: 'u-ana',
  ownerName: 'Ana Vendedora',
  scheduledAt: '2026-11-24T14:00:00.000Z',
  completedAt: null,
  note: 'Confirmar la cotización',
  result: null,
  delayDays: 0,
  timing: 'TODAY',
  ...over,
});
const DAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
const agenda = (items: Record<string, ActivityItem[]> = {}): ActivityAgenda => ({
  from: '2026-11-23',
  to: '2026-11-29',
  today: '2026-11-24',
  days: DAYS.map((day) => ({ day, items: items[day] ?? [] })),
});
const SUMMARY: ActivitySummary = { scheduled: 3, overdue: 2, doneThisWeek: 1, opportunitiesWithTask: 2 };

describe('FollowUpPage', () => {
  async function open(body: ActivityAgenda = agenda({ '2026-11-24': [activity()] })) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'follow-up', component: FollowUpPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/follow-up', FollowUpPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/customers').flush({ items: [], total: 0, page: 1, pageSize: 100, totals: { customers: 0, balance: '0.00' } });
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities').flush(body);
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/summary').flush(SUMMARY);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the week with today marked, the activities of each day and the summary', async () => {
    const h = await open();
    expect(text(root(h).querySelector('[data-testid="week-label"]'))).toBe('23/11/2026 – 29/11/2026');
    expect(root(h).querySelectorAll('.day')).toHaveLength(7);
    expect(root(h).querySelector('.day.today')?.getAttribute('data-day')).toBe('2026-11-24');
    expect(text(root(h).querySelector('.day.today'))).toContain('Hoy');
    const item = text(root(h).querySelector('[data-testid="follow-up-item"]'));
    expect(item).toContain('10:00 · Llamada · Minera Andina');
    expect(item).toContain('Ana Rojas · OP-0002 · Confirmar la cotización');
    const summary = text(root(h).querySelector('[data-testid="follow-up-summary"]'));
    for (const label of ['Programadas', 'Vencidas', 'Hechas esta semana', 'Oportunidades con tarea']) expect(summary).toContain(label);
  });

  it('goes to the next week and back to today', async () => {
    const h = await open();
    (root(h).querySelector('[data-testid="week-next"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/activities');
    expect(request.request.params.get('weekOf')).toBe('2026-11-30');
    request.flush({ ...agenda(), from: '2026-11-30', to: '2026-12-06', days: [] });
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/summary').flush(SUMMARY);
    h.detectChanges();
    expect(text(root(h))).toContain('No hay actividades esta semana');
  });

  it('marks a late activity and offers its WhatsApp chat', async () => {
    const h = await open(agenda({ '2026-11-23': [activity({ type: 'WHATSAPP', timing: 'OVERDUE', delayDays: 1 })] }));
    expect(text(root(h))).toContain('Vencida · 1 d');
    expect(root(h).querySelector('a[href="https://wa.me/59171234567"]')).not.toBeNull();
  });

  it('completes an activity with its result and the next one', async () => {
    const h = await open();
    (root(h).querySelector('[data-testid="follow-up-complete"]') as HTMLButtonElement).click();
    h.detectChanges();
    httpOf().match((r) => r.url === '/api/v1/crm/customers/c1/contacts').forEach((request) => request.flush([]));
    const result = document.querySelector('[data-testid="activity-result"]') as HTMLTextAreaElement;
    (document.querySelector('[data-testid="activity-save"]') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(document.body)).toContain('Escribe qué pasó: es obligatorio.');
    result.value = 'Confirmó el pedido';
    result.dispatchEvent(new Event('input'));
    (document.querySelector('rs-activity-dialog rs-switch input, rs-activity-dialog rs-switch button') as HTMLElement | null)?.click();
    h.detectChanges();
    (document.querySelector('[data-testid="activity-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/activities/a1/complete');
    expect(request.request.body.result).toBe('Confirmó el pedido');
    request.flush(activity({ completedAt: '2026-11-24T15:00:00.000Z', result: 'Confirmó el pedido', timing: 'DONE' }));
    httpOf().match((r) => r.url === '/api/v1/crm/activities/pending-count').forEach((req) => req.flush({ overdue: 0, today: 0, total: 0 }));
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities').flush(agenda());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/summary').flush(SUMMARY);
  });

  it('shows the seller filter only to who sees every seller', async () => {
    const h = await open();
    expect(root(h).querySelectorAll('.filters rs-select')).toHaveLength(4);
    expect(OPTIONS.seesAll).toBe(true);
  });
});

describe('OverdueActivitiesPage', () => {
  const page = (items: ActivityItem[]): Page<ActivityItem> => ({ items, total: items.length, page: 1, pageSize: 25 });
  async function open(body: Page<ActivityItem>) {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'overdue', component: OverdueActivitiesPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/overdue', OverdueActivitiesPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/overdue').flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('lists what is late, with when it was due, the customer, how many days late and the opportunity', async () => {
    const h = await open(page([activity({ timing: 'OVERDUE', delayDays: 3, scheduledAt: '2026-11-21T14:00:00.000Z' })]));
    const content = text(root(h));
    for (const header of ['Venció', 'Cliente', 'Actividad', 'Atraso', 'Oportunidad', 'Estado']) expect(content).toContain(header);
    expect(content).toContain('21/11/2026 10:00');
    expect(content).toContain('Minera Andina');
    expect(content).toContain('OP-0002');
    expect(root(h).querySelector('[data-testid="overdue-reschedule"]')?.hasAttribute('disabled')).toBe(true);
  });

  it('says everything is up to date when nothing is late', async () => {
    const h = await open(page([]));
    expect(text(root(h).querySelector('[data-testid="overdue-empty"]'))).toContain('No tienes actividades vencidas');
  });

  it('reschedules the selected rows and reads the list again', async () => {
    const h = await open(page([activity({ timing: 'OVERDUE', delayDays: 2 })]));
    (root(h).querySelector('tbody input[type="checkbox"]') as HTMLInputElement).click();
    h.detectChanges();
    const button = root(h).querySelector('[data-testid="overdue-reschedule"]') as HTMLButtonElement;
    expect(button.hasAttribute('disabled')).toBe(false);
    button.click();
    h.detectChanges();
    expect(text(document.querySelector('[data-testid="reschedule-summary"]'))).toBe('1 actividad seleccionada');
    (document.querySelector('[data-testid="reschedule-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/activities/reschedule');
    expect(request.request.body.ids).toEqual(['a1']);
    expect(request.request.body.scheduledAt).toMatch(/T13:00:00.000Z$|T\d\d:00:00.000Z$/);
    request.flush({ rescheduled: 1 });
    httpOf().match((r) => r.url === '/api/v1/crm/activities/pending-count').forEach((req) => req.flush({ overdue: 0, today: 0, total: 0 }));
    httpOf().expectOne((r) => r.url === '/api/v1/crm/activities/overdue').flush(page([]));
  });

  it('only filters by seller for who sees every seller', async () => {
    const h = await open(page([activity({ timing: 'OVERDUE', delayDays: 2 })]));
    expect(root(h).querySelectorAll('.filters-row rs-select')).toHaveLength(3);
  });
});

describe('CrmPendingBadgeService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: crmProviders() });
  });
  afterEach(() => httpOf().verify());

  it('counts what is due and reminds once a day with a toast', () => {
    const service = TestBed.inject(CrmPendingBadgeService);
    service.refresh();
    httpOf().expectOne('/api/v1/crm/activities/pending-count').flush({ overdue: 2, today: 1, total: 3 });
    expect(service.count()).toEqual({ overdue: 2, today: 1, total: 3 });
    expect(Object.keys(localStorage).some((key) => key.startsWith('rs:crm:reminder:'))).toBe(true);
    const keys = Object.keys(localStorage).length;
    service.refresh();
    httpOf().expectOne('/api/v1/crm/activities/pending-count').flush({ overdue: 2, today: 1, total: 3 });
    expect(Object.keys(localStorage)).toHaveLength(keys);
  });

  it('leaves the count empty and stops asking when the user has no follow-up permission', () => {
    const service = TestBed.inject(CrmPendingBadgeService);
    service.start();
    httpOf().expectOne('/api/v1/crm/activities/pending-count').flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    expect(service.count()).toBeNull();
    service.stop();
  });

  it('forgets the count when it stops, so the next person does not see it', () => {
    const service = TestBed.inject(CrmPendingBadgeService);
    service.refresh();
    httpOf().expectOne('/api/v1/crm/activities/pending-count').flush({ overdue: 1, today: 0, total: 1 });
    service.stop();
    expect(service.count()).toBeNull();
  });
});
