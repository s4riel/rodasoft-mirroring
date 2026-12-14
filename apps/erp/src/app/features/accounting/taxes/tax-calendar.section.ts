import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TAX_FORM_LABELS, type TaxCalendarItem, type TaxCalendarResponse, type TaxForm } from '@rodasoft/domain';
import { ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, NoteComponent, SelectComponent, SkeletonComponent, type DocTableColumn, type DocTableRow, type SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { TaxesApi } from './taxes-api.service';
import { bs, dueText, duePill, periodText } from './taxes-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'form', label: 'Formulario' },
  { key: 'period', label: 'Período' },
  { key: 'dueDate', label: 'Vence', width: 'var(--size-filter)' },
  { key: 'state', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'amount', label: 'A pagar (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', width: 'var(--size-filter)' },
];

/**
 * CN-40 · The calendar of tax obligations (HU-CON-24), also used filtered as the IVA and IT view and as the IUE view: every form with its due date from the
 * NIT, whether it is filed or paid, and the way into each return.
 */
@Component({
  selector: 'rs-tax-calendar-section',
  imports: [ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, NoteComponent, RouterLink, SelectComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tax-calendar.section.html',
  styleUrl: './taxes.scss',
})
export class TaxCalendarSection {
  private readonly api = inject(TaxesApi);

  /** The forms shown; empty for all of them. */
  readonly forms = input<readonly TaxForm[]>([]);
  readonly label = input('Calendario tributario');

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<TaxCalendarResponse | null>(null);
  protected readonly year = signal(Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(new Date()).slice(0, 4)));
  protected readonly yearText = computed(() => String(this.year()));
  protected readonly yearOptions = computed<SelectOption<string>[]>(() => [this.year() - 1, this.year(), this.year() + 1].map((value) => ({ value: String(value), label: `Gestión ${value}` })));

  protected readonly items = computed<TaxCalendarItem[]>(() => {
    const data = this.data();
    const forms = this.forms();
    const year = String(this.year());
    return (data?.items ?? []).filter((item) => (forms.length === 0 || forms.includes(item.form)) && (item.period.startsWith(year) || item.dueDate.startsWith(year))).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.form.localeCompare(b.form));
  });
  protected readonly upcoming = computed(() => (this.data()?.upcoming ?? []).filter((item) => this.forms().length === 0 || this.forms().includes(item.form)).slice(0, 3));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((item) => ({
      id: `${item.form}:${item.period}`,
      label: `${item.form} ${item.period}`,
      cells: {
        form: TAX_FORM_LABELS[item.form],
        period: periodText(item.form, item.period),
        dueDate: `${formatDay(item.dueDate)} · ${item.state === 'PAID' || item.state === 'FILED' ? '' : dueText(item.days)}`.replace(/ · $/, ''),
        state: duePill(item.state),
        amount: item.amountToPay ? bs(item.amountToPay).replace('Bs ', '') : '',
      },
    })),
  );
  protected readonly itemById = computed(() => new Map(this.items().map((item) => [`${item.form}:${item.period}`, item])));
  protected readonly formLabels = TAX_FORM_LABELS;
  protected readonly periodText = periodText;
  protected readonly dueText = dueText;
  protected readonly formatDay = formatDay;

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.calendar(this.year()).subscribe({
      next: (response) => {
        this.data.set(response);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected setYear(value: unknown) {
    this.year.set(Number(value));
    this.load();
  }

  protected link(id: string): string[] {
    const item = this.itemById().get(id);
    return item ? ['/accounting/taxes', item.form, item.period] : ['/accounting/taxes'];
  }
}
