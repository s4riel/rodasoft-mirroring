import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { auditActionLabel, auditEntityLabel, type ReportRow } from '@rodasoft/domain';
import { DateRangePickerComponent, DocTableComponent, DrawerComponent, EmptyStateIllustratedComponent, FieldComponent, KpiCardComponent, NoteComponent, PaginationComponent, ReportLayoutComponent, SelectComponent, SkeletonComponent, type DateRangeValue, type SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { formatCell, formatNumber, tableColumns, tableRows } from '../shared/report-format';
import { ReportPage, selectedText } from '../shared/report-page';

interface AuditFilters {
  actions: string[];
  entities: string[];
  users: { id: string; name: string }[];
}

interface AuditDetail {
  id: string;
  createdAt: string;
  user: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  ip: string | null;
  userAgent: string | null;
  before: unknown;
  after: unknown;
}

const pretty = (value: unknown): string => (value === null || value === undefined ? '—' : JSON.stringify(value, null, 2));

/**
 * HU-REP-06 · the audit log, read only: filters by range, user, entity and action, a page of 50 rows and, per row, a drawer with the
 * state before and after. The API redacts credentials; nothing here edits or deletes a record.
 */
@Component({
  selector: 'rs-audit-log-page',
  imports: [DateRangePickerComponent, DocTableComponent, DrawerComponent, EmptyStateIllustratedComponent, FieldComponent, KpiCardComponent, NoteComponent, PaginationComponent, ReportLayoutComponent, SelectComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './audit-log.page.html',
  styleUrl: './audit-log.page.scss',
})
export class AuditLogPage extends ReportPage<ReportRow> {
  protected override readonly path = 'audit/log';

  protected override get extraDefaults(): Record<string, string> {
    return { userId: '', entity: '', action: '', page: '1' };
  }

  protected readonly options = signal<AuditFilters>({ actions: [], entities: [], users: [] });
  protected readonly userOptions = computed<SelectOption<string>[]>(() => this.options().users.map((user) => ({ value: user.id, label: user.name })));
  protected readonly entityOptions = computed<SelectOption<string>[]>(() => this.options().entities.map((entity) => ({ value: entity, label: auditEntityLabel(entity) })));
  protected readonly actionOptions = computed<SelectOption<string>[]>(() => this.options().actions.map((action) => ({ value: action, label: auditActionLabel(action) })));

  protected readonly columns = computed(() => tableColumns(this.result()?.columns ?? []));
  protected readonly rows = computed(() => tableRows(this.result()?.columns ?? [], this.result()?.rows ?? []));
  protected readonly total = computed(() => formatNumber(this.result()?.page?.total ?? 0));
  protected readonly pageCount = computed(() => {
    const page = this.result()?.page;
    return page ? Math.max(1, Math.ceil(page.total / page.size)) : 1;
  });
  protected readonly currentPage = computed(() => Number(this.extra()['page'] || 1));

  protected readonly detailOpen = signal(false);
  protected readonly detail = signal<AuditDetail | null>(null);
  protected readonly detailError = signal<string | null>(null);
  protected readonly before = computed(() => pretty(this.detail()?.before));
  protected readonly after = computed(() => pretty(this.detail()?.after));
  protected readonly detailHeading = computed(() => {
    const action = this.detail()?.action;
    return action ? auditActionLabel(action) : 'Detalle del evento';
  });
  protected readonly entityName = auditEntityLabel;

  override ngOnInit(): void {
    super.ngOnInit();
    this.loadOptions();
  }

  /** A new range starts again on page 1 and offers the users, entities and actions seen in it. */
  protected override setRange(range: DateRangeValue): void {
    super.setRange(range);
    if (range.from && range.to) {
      this.setExtra('page', '1');
      this.loadOptions();
    }
  }

  protected filter(key: 'userId' | 'entity' | 'action', value: unknown): void {
    this.setExtra(key, selectedText(value));
    this.setExtra('page', '1');
  }

  protected when(iso: string): string {
    return formatCell('date', iso) as string;
  }

  protected goTo(page: number): void {
    this.setExtra('page', String(page));
  }

  protected open(id: string): void {
    this.detail.set(null);
    this.detailError.set(null);
    this.detailOpen.set(true);
    this.api
      .raw<AuditDetail>(`audit/log/${id}`, {})
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (detail) => this.detail.set(detail), error: (err: unknown) => this.detailError.set(problemOf(err).message) });
  }

  private loadOptions(): void {
    const { from, to } = this.range();
    if (!from || !to) return;
    this.api
      .raw<AuditFilters>('audit/filters', { from, to })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (options) => this.options.set(options), error: () => undefined });
  }
}
