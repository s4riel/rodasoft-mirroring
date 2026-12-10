import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { OpportunityBoard, OpportunityCard, OpportunityMachineStage } from '@rodasoft/domain';
import { KanbanColumnComponent, RowActionComponent, SelectComponent } from '@rodasoft/ui';
import { answerOptions, crmProviders, http as httpOf, SELLER, text } from '../crm.testing';
import { OpportunitiesBoardPage } from './opportunities-board.page';
import { toastText } from '../../../core/toasts.testing';

@Component({ template: '' })
class StubPage {}

const card = (over: Partial<OpportunityCard> = {}): OpportunityCard => ({
  id: 'o1',
  number: 'OP-0001',
  stage: 'PROSPECT',
  customerId: 'c1',
  customerName: 'Minera Andina',
  quoteId: 'q1',
  quoteNumber: 'COT-000012',
  quoteStatus: 'SENT',
  amount: '2500.00',
  expectedCloseDate: '2026-12-15',
  ownerId: 'u-ana',
  ownerName: 'Ana Vendedora',
  probability: 10,
  updatedAt: '2026-11-20T15:00:00.000Z',
  ...over,
});
const STAGES: OpportunityMachineStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST'];
const board = (cards: OpportunityCard[] = [card()]): OpportunityBoard => ({
  columns: STAGES.map((stage) => ({ stage, count: cards.filter((item) => item.stage === stage).length, items: cards.filter((item) => item.stage === stage) })),
});

describe('OpportunitiesBoardPage', () => {
  async function open(granted?: readonly string[], body: OpportunityBoard = board()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'board', component: OpportunitiesBoardPage },
          { path: 'crm/opportunities/new', component: StubPage },
          { path: 'crm/opportunities/:id', component: StubPage },
        ]),
        ...crmProviders(granted),
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/board', OpportunitiesBoardPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board').flush(body);
    harness.detectChanges();
    return harness;
  }
  const root = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const column = (h: RouterTestingHarness, stage: string) => h.fixture.debugElement.queryAll(By.directive(KanbanColumnComponent)).find((item) => item.componentInstance.columnId() === stage)!;
  const move = (h: RouterTestingHarness, id: string, from: string, to: string) => {
    column(h, to).componentInstance.moved.emit({ id, from, to, index: 0 });
    h.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('draws the five columns with their names and counts, and a card with number, customer, quote, amount and seller', async () => {
    const h = await open(undefined, board([card(), card({ id: 'o2', number: 'OP-0002', stage: 'QUOTED', customerName: 'Agro Valles' })]));
    expect(h.fixture.debugElement.queryAll(By.directive(KanbanColumnComponent)).map((item) => item.componentInstance.label())).toEqual(['Prospecto', 'Cotizado', 'Negociación', 'Ganada', 'Perdida']);
    const prospect = text(column(h, 'PROSPECT').nativeElement);
    expect(prospect).toContain('OP-0001');
    expect(prospect).toContain('Minera Andina');
    expect(prospect).toContain('Cotización COT-000012');
    expect(prospect).toContain('Bs 2.500,00');
    expect(prospect).toContain('Ana Vendedora');
    expect(prospect).toContain('10 %');
    expect(text(column(h, 'QUOTED').nativeElement)).toContain('Agro Valles');
    expect(text(column(h, 'WON').nativeElement)).toContain('Sin oportunidades');
  });

  it('shows the first-use empty state when there is nothing and no filter', async () => {
    const h = await open(undefined, board([]));
    expect(text(root(h))).toContain('Aún no hay oportunidades');
  });

  it('reads the board again with the filters of the screen', async () => {
    const h = await open();
    const sector = h.fixture.debugElement.queryAll(By.directive(SelectComponent))[0];
    sector.componentInstance.value.set('sec-mining');
    h.detectChanges();
    const request = httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board');
    expect(request.request.params.get('sectorId')).toBe('sec-mining');
    request.flush(board([card({ customerName: 'Solo minería' })]));
    h.detectChanges();
    expect(text(root(h))).toContain('Solo minería');
  });

  it('moves a card to another stage when it is dropped there, with the version it was read at', async () => {
    const h = await open();
    move(h, 'o1', 'PROSPECT', 'NEGOTIATION');
    const request = httpOf().expectOne('/api/v1/crm/opportunities/o1/stage');
    expect(request.request.body).toEqual({ stage: 'NEGOTIATION', expectedUpdatedAt: '2026-11-20T15:00:00.000Z' });
    request.flush({});
    httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board').flush(board([card({ stage: 'NEGOTIATION', probability: 60 })]));
    h.detectChanges();
    expect(text(column(h, 'NEGOTIATION').nativeElement)).toContain('OP-0001');
  });

  it('opens the lost dialog when a card is dropped on "Perdida", and moves nothing until the reason is chosen', async () => {
    const h = await open();
    move(h, 'o1', 'PROSPECT', 'LOST');
    httpOf().expectNone('/api/v1/crm/opportunities/o1/stage');
    expect(text(document.body)).toContain('Marcar como perdida');
    expect(text(document.body)).toContain('OP-0001 · Minera Andina');
    (document.querySelector('[data-testid="lost-confirm"]') as HTMLButtonElement).click();
    h.detectChanges();
    httpOf().expectNone('/api/v1/crm/opportunities/o1/stage');
    expect(text(document.body)).toContain('Elige el motivo por el que se perdió.');
  });

  it('sends the reason and the comment of a lost opportunity', async () => {
    const h = await open();
    move(h, 'o1', 'PROSPECT', 'LOST');
    const reason = (Array.from(document.querySelectorAll('rs-lost-opportunity-dialog rs-filter-chip button')) as HTMLButtonElement[]).find((button) => text(button) === 'Precio') as HTMLButtonElement;
    reason.click();
    h.detectChanges();
    const comment = document.querySelector('[data-testid="lost-comment"]') as HTMLTextAreaElement;
    comment.value = 'Encontró un precio menor';
    comment.dispatchEvent(new Event('input'));
    (document.querySelector('[data-testid="lost-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/crm/opportunities/o1/stage');
    expect(request.request.body).toEqual({ stage: 'LOST', lostReason: 'PRICE', lostComment: 'Encontró un precio menor', expectedUpdatedAt: '2026-11-20T15:00:00.000Z' });
    request.flush({});
    httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board').flush(board([card({ stage: 'LOST' })]));
  });

  it('tells the person when someone else moved the card first, and shows the board as it is now', async () => {
    const h = await open();
    move(h, 'o1', 'PROSPECT', 'QUOTED');
    httpOf().expectOne('/api/v1/crm/opportunities/o1/stage').flush({ code: 'OPPORTUNITY_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board').flush(board([card({ stage: 'NEGOTIATION' })]));
    h.detectChanges();
    expect(toastText()).toContain('Otro usuario movió esta oportunidad');
    expect(text(column(h, 'NEGOTIATION').nativeElement)).toContain('OP-0001');
  });

  it('offers a won card only the open stages, not "Perdida", and refuses a drop the machine does not allow', async () => {
    const h = await open(undefined, board([card({ id: 'o5', number: 'OP-0005', stage: 'WON' })]));
    const menu = h.fixture.debugElement.queryAll(By.directive(RowActionComponent))[0]?.componentInstance.items() as { label: string }[];
    expect(menu.map((item) => item.label)).toEqual(['Ver oportunidad', 'Mover a Prospecto', 'Mover a Cotizado', 'Mover a Negociación']);
    move(h, 'o5', 'WON', 'LOST');
    httpOf().expectNone('/api/v1/crm/opportunities/o5/stage');
    expect(toastText()).toContain('solo se puede reabrir');
  });

  it('puts the card back in its column when the lost dialog is cancelled', async () => {
    const h = await open();
    const before = column(h, 'PROSPECT').nativeElement.querySelector('rs-request-card');
    move(h, 'o1', 'PROSPECT', 'LOST');
    (document.querySelector('rs-lost-opportunity-dialog button[variant="ghost"], rs-lost-opportunity-dialog .actions button') as HTMLButtonElement).click();
    h.detectChanges();
    const after = column(h, 'PROSPECT').nativeElement.querySelector('rs-request-card');
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    httpOf().expectNone('/api/v1/crm/opportunities/o1/stage');
  });

  it('offers the keyboard alternative "Mover a…" on each card', async () => {
    const h = await open();
    expect(root(h).querySelectorAll('rs-row-action').length).toBeGreaterThan(0);
    expect(root(h).querySelector('[aria-label="Acciones de OP-0001"]')).not.toBeNull();
  });

  it('a user who may only view opportunities cannot drag them nor create new ones', async () => {
    const h = await open(['crm.opportunities.view']);
    move(h, 'o1', 'PROSPECT', 'QUOTED');
    httpOf().expectNone('/api/v1/crm/opportunities/o1/stage');
    expect(root(h).querySelector('[data-testid="opportunities-new"]')).toBeNull();
    expect(SELLER).toContain('crm.opportunities.manage');
  });

  it('shows a retry when the board fails', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([{ path: 'board', component: OpportunitiesBoardPage }]), ...crmProviders()] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/board', OpportunitiesBoardPage);
    answerOptions(httpOf());
    httpOf().expectOne((r) => r.url === '/api/v1/crm/opportunities/board').flush({ code: 'INTERNAL', message: 'x' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('No pudimos cargar las oportunidades');
  });
});
