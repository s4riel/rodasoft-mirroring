import { CdkDrag } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { OpportunityBoard, OpportunityBoardQuery, OpportunityCard, OpportunityMachineStage, CrmOptions } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EmptyStateIllustratedComponent,
  FilterBarProductsComponent,
  IconComponent,
  KanbanBoardComponent,
  KanbanColumnComponent,
  PageHeaderComponent,
  RequestCardComponent,
  RowActionComponent,
  RS_PERMISSIONS,
  SelectComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { KanbanMove, RowMenuItem, SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { CrmApi } from '../crm-api.service';
import { crmMessage, formatBs, formatDay, initialsOf, LOST_REASON_LABEL, STAGE_LABEL, STAGE_PILL } from '../crm-format';
import { LostOpportunityDialog, type LostOpportunityResult } from './lost-opportunity.dialog';

const SEARCH_DEBOUNCE_MS = 300;
const STAGE_OPTIONS: SelectOption<OpportunityMachineStage>[] = (Object.keys(STAGE_LABEL) as OpportunityMachineStage[]).map((value) => ({ value, label: STAGE_LABEL[value] }));

/**
 * CR-05 · The opportunities board (HU-CRM-02): one column per stage with its count, a card for each opportunity, drag and drop to change the stage
 * (audited on the server, under the row lock, with the `updatedAt` the card was read with), the filters and the export. Dropping on "Perdida" asks for
 * the reason first. The keyboard alternative to dragging is the "Mover a…" menu of each card.
 */
@Component({
  selector: 'rs-opportunities-board-page',
  imports: [
    ButtonComponent,
    CanDirective,
    CdkDrag,
    EmptyStateIllustratedComponent,
    FilterBarProductsComponent,
    IconComponent,
    KanbanBoardComponent,
    KanbanColumnComponent,
    LostOpportunityDialog,
    PageHeaderComponent,
    RequestCardComponent,
    RouterLink,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opportunities-board.page.html',
  styleUrl: './opportunities-board.page.scss',
})
export class OpportunitiesBoardPage {
  private readonly api = inject(CrmApi);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly permissions = inject(RS_PERMISSIONS);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Oportunidades' }];
  protected readonly stageLabel = STAGE_LABEL;
  protected readonly stagePill = STAGE_PILL;
  protected readonly stageOptions = STAGE_OPTIONS;
  protected readonly formatBs = formatBs;
  protected readonly formatDay = formatDay;
  protected readonly initials = initialsOf;
  protected readonly skeletons = [0, 1, 2, 3, 4];

  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly board = signal<OpportunityBoard | null>(null);
  protected readonly options = signal<CrmOptions | null>(null);
  protected readonly exporting = signal(false);

  protected readonly search = signal('');
  protected readonly sectorId = signal<string | null>(null);
  protected readonly stage = signal<OpportunityMachineStage | null>(null);
  protected readonly ownerId = signal<string | null>(null);

  protected readonly lostOpen = signal(false);
  protected readonly lostTarget = signal<OpportunityCard | null>(null);
  protected readonly lostBusy = signal(false);
  /** Changing it rebuilds the board: CDK moves the card's DOM node on a drop, and a move that did not happen must put it back. */
  protected readonly renderKey = signal(0);

  protected readonly canManage = computed(() => this.permissions().has('crm.opportunities.manage'));
  protected readonly sectorOptions = computed<SelectOption<string>[]>(() => (this.options()?.sectors ?? []).map((sector) => ({ value: sector.id, label: sector.name })));
  protected readonly sellerOptions = computed<SelectOption<string>[]>(() => (this.options()?.sellers ?? []).map((seller) => ({ value: seller.id, label: seller.name })));
  protected readonly columns = computed(() => this.board()?.columns ?? []);
  protected readonly total = computed(() => this.columns().reduce((sum, column) => sum + column.count, 0));
  protected readonly hasFilters = computed(() => !!this.search().trim() || !!this.sectorId() || !!this.stage() || !!this.ownerId());
  protected readonly lostLabel = computed(() => (this.lostTarget() ? `${this.lostTarget()?.number} · ${this.lostTarget()?.customerName}` : ''));

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
    this.api.options().subscribe({ next: (options) => this.options.set(options), error: () => undefined });
    this.load();
  }

  private query(): OpportunityBoardQuery {
    return { q: this.search().trim() || undefined, sectorId: this.sectorId() ?? undefined, stage: this.stage() ?? undefined, ownerId: this.ownerId() ?? undefined };
  }

  protected load() {
    this.state.set('loading');
    this.api.board(this.query()).subscribe({
      next: (board) => {
        this.board.set(board);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(crmMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  /** Reads the board again without the loading state, so a move that failed puts the cards back where the server has them. */
  private refresh() {
    this.api.board(this.query()).subscribe({
      next: (board) => {
        this.board.set(board);
        this.renderKey.update((key) => key + 1);
      },
      error: () => undefined,
    });
  }

  /** The lost dialog closed by the person (Cancelar, Escape, backdrop): the card goes back to the column the server has it in. */
  protected lostOpenChange(open: boolean) {
    this.lostOpen.set(open);
    if (!open && !this.lostBusy()) this.renderKey.update((key) => key + 1);
  }

  protected onSearch(text: string) {
    this.search.set(text);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), SEARCH_DEBOUNCE_MS);
  }

  protected setFilter(filter: 'sector' | 'stage' | 'owner', value: unknown) {
    const next = value ? String(value) : null;
    if (filter === 'sector') this.sectorId.set(next);
    if (filter === 'stage') this.stage.set(next as OpportunityMachineStage | null);
    if (filter === 'owner') this.ownerId.set(next);
    this.load();
  }

  protected clearAll() {
    clearTimeout(this.searchTimer);
    this.search.set('');
    this.sectorId.set(null);
    this.stage.set(null);
    this.ownerId.set(null);
    this.load();
  }

  // ── Moving a card ──

  protected onMoved(move: KanbanMove) {
    const card = this.columns().flatMap((column) => column.items).find((item) => item.id === move.id);
    if (!card || !this.canManage()) return;
    const target = move.to as OpportunityMachineStage;
    if (!this.targetsOf(card).includes(target)) {
      // a drop the machine does not allow (a closed card onto the other closed column): put the card back
      this.toast.warning(`Una oportunidad ${STAGE_LABEL[card.stage].toLowerCase()} solo se puede reabrir a una etapa abierta.`);
      this.renderKey.update((key) => key + 1);
      return;
    }
    this.moveTo(card, target);
  }

  /** The stages a card may go to: an open one goes anywhere else, a won or lost one can only be reopened to an open stage (`opportunityMachine`). */
  private targetsOf(card: OpportunityCard): OpportunityMachineStage[] {
    const closed = card.stage === 'WON' || card.stage === 'LOST';
    return this.columns().map((column) => column.stage).filter((stage) => stage !== card.stage && (!closed || (stage !== 'WON' && stage !== 'LOST')));
  }

  /** The "Mover a…" menu of a card: the stages its machine allows. */
  protected moveMenu(card: OpportunityCard): RowMenuItem[] {
    const items: RowMenuItem[] = [{ key: 'view', label: 'Ver oportunidad', icon: 'eye' }];
    if (this.canManage()) {
      for (const target of this.targetsOf(card)) {
        items.push({ key: `move:${target}`, label: `Mover a ${STAGE_LABEL[target]}`, icon: 'arrow' });
      }
    }
    return items;
  }

  protected onCardAction(card: OpportunityCard, key: string) {
    if (key === 'view') void this.router.navigate(['/crm/opportunities', card.id]);
    if (key.startsWith('move:')) this.moveTo(card, key.slice(5) as OpportunityMachineStage);
  }

  private moveTo(card: OpportunityCard, target: OpportunityMachineStage) {
    if (target === 'LOST') {
      this.lostTarget.set(card);
      this.lostOpen.set(true);
      return;
    }
    this.api.changeStage(card.id, { stage: target, expectedUpdatedAt: card.updatedAt }).subscribe({
      next: () => {
        // the toast is a live region: it tells a person who moved the card without the mouse where it went
        this.toast.info(`${card.number} movida a ${STAGE_LABEL[target]}.`);
        this.refresh();
      },
      error: (err: unknown) => {
        this.toast.danger(crmMessage(problemOf(err)));
        this.refresh();
      },
    });
  }

  protected lost(result: LostOpportunityResult) {
    const card = this.lostTarget();
    if (!card || this.lostBusy()) return;
    this.lostBusy.set(true);
    this.api.changeStage(card.id, { stage: 'LOST', lostReason: result.reason, lostComment: result.comment, expectedUpdatedAt: card.updatedAt }).subscribe({
      next: () => {
        this.lostBusy.set(false);
        this.lostOpen.set(false);
        this.toast.success(`${card.number} marcada como perdida: ${LOST_REASON_LABEL[result.reason]}.`);
        this.refresh();
      },
      error: (err: unknown) => {
        this.lostBusy.set(false);
        this.lostOpen.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
        this.refresh();
      },
    });
  }

  protected newOpportunity() {
    void this.router.navigate(['/crm/opportunities/new']);
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.exportOpportunities(this.query()).subscribe({
      next: (blob) => {
        saveBlob(blob, 'oportunidades.xlsx');
        this.exporting.set(false);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
      },
    });
  }
}
