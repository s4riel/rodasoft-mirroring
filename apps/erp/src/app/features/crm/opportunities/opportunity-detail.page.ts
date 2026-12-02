import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { OpportunityDetail, OpportunityMachineStage } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  IconComponent,
  KpiCardComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  StepsComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { ActivityDialog } from '../activities/activity.dialog';
import { CrmApi } from '../crm-api.service';
import { ACTIVITY_LABEL, crmMessage, formatBs, formatDateTime, formatDay, LOST_REASON_LABEL, STAGE_LABEL, STAGE_PILL } from '../crm-format';
import { LostOpportunityDialog, type LostOpportunityResult } from './lost-opportunity.dialog';

const STEP_STAGES: OpportunityMachineStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON'];
const STEPS = STEP_STAGES.map((stage) => STAGE_LABEL[stage]);

const LINE_COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code', width: '9rem' },
  { key: 'name', label: 'Producto' },
  { key: 'quantity', label: 'Cant.', type: 'number', width: '5rem' },
  { key: 'unitPrice', label: 'Precio', type: 'number', width: '8rem' },
  { key: 'lineTotal', label: 'Subtotal', type: 'number', width: '9rem' },
  { key: 'stock', label: 'Stock', type: 'status', width: '12rem' },
];

/**
 * CR-06b · Opportunity detail (HU-CRM-02, 09): the stage stepper, the value, customer, probability and expected close, the lines of the linked quote
 * with their stock against the minimum, the next pending activity, and the actions: "Marcar como perdida", "Registrar actividad" and "Pasar a …".
 * A won or lost opportunity can be reopened to the open stage it had.
 */
@Component({
  selector: 'rs-opportunity-detail-page',
  imports: [
    ActivityDialog,
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    IconComponent,
    KpiCardComponent,
    LostOpportunityDialog,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    StepsComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opportunity-detail.page.html',
  styleUrl: './opportunity-detail.page.scss',
})
export class OpportunityDetailPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly opportunityId = this.route.snapshot.paramMap.get('id') as string;
  protected readonly steps = STEPS;
  protected readonly lineColumns = LINE_COLUMNS;
  protected readonly stageLabel = STAGE_LABEL;
  protected readonly stagePill = STAGE_PILL;
  protected readonly activityLabel = ACTIVITY_LABEL;
  protected readonly lostReasonLabel = LOST_REASON_LABEL;
  protected readonly formatBs = formatBs;
  protected readonly formatDay = formatDay;
  protected readonly formatDateTime = formatDateTime;

  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly opportunity = signal<OpportunityDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly lostOpen = signal(false);
  protected readonly activityOpen = signal(false);

  protected readonly closed = computed(() => this.opportunity()?.stage === 'WON' || this.opportunity()?.stage === 'LOST');
  protected readonly currentStep = computed(() => {
    const opportunity = this.opportunity();
    if (!opportunity) return 1;
    const shown = opportunity.stage === 'LOST' ? opportunity.lastOpenStage : opportunity.stage;
    return Math.max(1, STEP_STAGES.indexOf(shown) + 1);
  });
  protected readonly breadcrumbs = computed(() => [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Oportunidades', link: '/crm/opportunities' }, { label: this.opportunity()?.number ?? 'Oportunidad' }]);
  protected readonly nextLabel = computed(() => {
    const next = this.opportunity()?.nextStage;
    return next ? (next === 'WON' ? 'Pasar a Ganada' : `Pasar a ${STAGE_LABEL[next]}`) : '';
  });
  protected readonly lineRows = computed<DocTableRow[]>(() =>
    (this.opportunity()?.quoteLines ?? []).map((line) => ({
      id: line.productId,
      cells: {
        code: line.code,
        name: line.name,
        quantity: line.quantity,
        unitPrice: formatBs(line.unitPrice),
        lineTotal: formatBs(line.lineTotal),
        stock: line.lowStock ? { label: `${line.stock} · Bajo mínimo`, status: 'warning' as const } : { label: `${line.stock} · Normal`, status: 'success' as const },
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.opportunity(this.opportunityId).subscribe({
      next: (opportunity) => {
        this.opportunity.set(opportunity);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(crmMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected edit() {
    void this.router.navigate(['/crm/opportunities', this.opportunityId, 'edit']);
  }

  protected advance() {
    const opportunity = this.opportunity();
    if (!opportunity?.nextStage) return;
    this.run(this.api.changeStage(opportunity.id, { stage: opportunity.nextStage, expectedUpdatedAt: opportunity.updatedAt }), opportunity.nextStage === 'WON' ? 'Oportunidad ganada.' : 'Oportunidad movida.');
  }

  protected reopen() {
    const opportunity = this.opportunity();
    if (opportunity) this.run(this.api.reopen(opportunity.id, opportunity.updatedAt), 'Oportunidad reabierta.');
  }

  protected lost(result: LostOpportunityResult) {
    const opportunity = this.opportunity();
    if (!opportunity) return;
    this.run(this.api.changeStage(opportunity.id, { stage: 'LOST', lostReason: result.reason, lostComment: result.comment, expectedUpdatedAt: opportunity.updatedAt }), 'Oportunidad marcada como perdida.', () => this.lostOpen.set(false));
  }

  protected activitySaved() {
    this.toast.success('Actividad registrada.');
    this.load();
  }

  private run(request: ReturnType<CrmApi['reopen']>, success: string, after?: () => void) {
    if (this.busy()) return;
    this.busy.set(true);
    request.subscribe({
      next: (opportunity) => {
        this.busy.set(false);
        after?.();
        this.opportunity.set(opportunity);
        this.toast.success(success);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        after?.();
        this.toast.danger(crmMessage(problemOf(err)));
        this.load();
      },
    });
  }
}
