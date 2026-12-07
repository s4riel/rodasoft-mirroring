import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ENTRY_SOURCE_LABELS, LEDGER_PAGE_SIZE_DEFAULT, type AccountItem, type CostCenterItem, type LedgerQuery, type LedgerResponse, type PartyOption } from '@rodasoft/domain';
import {
  AccountPickerComponent,
  AccountPickerOption,
  ButtonComponent,
  CanDirective,
  DateRangePickerComponent,
  DateRangeValue,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  NoteComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { moneyOrBlank, signedMoney } from './book-format';
import { VoucherDrawerComponent } from './voucher-drawer.component';

type LoadState = 'idle' | 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'number', label: 'Comprobante', type: 'custom', width: 'var(--size-filter)' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'party', label: 'Tercero', width: 'var(--size-card-md)' },
  { key: 'debit', label: 'Debe', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Haber', type: 'number', width: 'var(--size-filter)' },
  { key: 'balance', label: 'Saldo', type: 'number', width: 'var(--size-filter)' },
];

const OPENING_ROW_ID = 'opening-balance';

/**
 * CN-20 · The general ledger (HU-CON-05): one account over a range of days, with its opening balance, the movements (date, voucher, gloss, third party, Debe,
 * Haber) and the balance after each, and the closing balance. The voucher number opens a drawer with the voucher and its origin. The filters live in the URL, so
 * the trial balance (and a bookmark) can open this screen on an account and a range. Excel and PDF files are the legal ledger book.
 */
@Component({
  selector: 'rs-ledger-page',
  imports: [
    AccountPickerComponent,
    ButtonComponent,
    CanDirective,
    DateRangePickerComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    IconComponent,
    NoteComponent,
    PageHeaderComponent,
    PaginationComponent,
    SelectComponent,
    SkeletonComponent,
    VoucherDrawerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './ledger.page.html',
  styleUrls: ['../accounting-list.scss', './books.scss'],
})
export class LedgerPage {
  private readonly api = inject(AccountingApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Libro mayor' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly pageSize = LEDGER_PAGE_SIZE_DEFAULT;
  protected readonly sourceLabels = ENTRY_SOURCE_LABELS;
  protected readonly signedMoney = signedMoney;
  protected readonly formatDay = formatDay;

  protected readonly state = signal<LoadState>('idle');
  protected readonly errorMessage = signal('');
  protected readonly ledger = signal<LedgerResponse | null>(null);

  protected readonly accounts = signal<readonly AccountPickerOption[]>([]);
  protected readonly parties = signal<readonly SelectOption<string>[]>([]);
  protected readonly costCenters = signal<readonly SelectOption<string>[]>([]);

  protected readonly accountId = signal<string | null>(null);
  protected readonly range = signal<DateRangeValue>({ from: null, to: null });
  /** `CUSTOMER:<id>` or `SUPPLIER:<id>`. */
  protected readonly partyKey = signal<string | null>(null);
  protected readonly costCenterId = signal<string | null>(null);
  protected readonly page = signal(1);

  protected readonly voucherId = signal<string | null>(null);
  protected readonly voucherOpen = signal(false);
  protected readonly exporting = signal<'xlsx' | 'pdf' | null>(null);
  protected readonly exportError = signal<string | null>(null);

  protected readonly pageCount = computed(() => Math.max(1, Math.ceil((this.ledger()?.total ?? 0) / this.pageSize)));
  protected readonly hasFilters = computed(() => !!(this.partyKey() || this.costCenterId()));
  protected readonly canQuery = computed(() => !!(this.accountId() && this.range().from && this.range().to));

  /** The opening balance is the first row, then the movements; the range's totals and the closing balance are the foot. */
  protected readonly rows = computed<DocTableRow[]>(() => {
    const ledger = this.ledger();
    if (!ledger) return [];
    const opening: DocTableRow = {
      id: OPENING_ROW_ID,
      cells: { date: formatDay(ledger.from), number: '', gloss: 'Saldo inicial', party: '', debit: '', credit: '', balance: signedMoney(ledger.openingBalance) },
    };
    const movements = ledger.items.map(
      (row, index): DocTableRow => ({
        id: `${row.entryId}:${index}`,
        label: row.entryNumber,
        cells: {
          date: formatDay(row.date),
          number: row.entryNumber,
          gloss: ledger.account.isPostable ? row.gloss : `${row.accountCode} · ${row.gloss}`,
          party: row.partyName ?? '',
          debit: moneyOrBlank(row.debit),
          credit: moneyOrBlank(row.credit),
          balance: signedMoney(row.balance),
        },
      }),
    );
    return [opening, ...movements];
  });
  protected readonly totalsRow = computed(() => {
    const ledger = this.ledger();
    return ledger
      ? { gloss: 'Totales y saldo final', debit: signedMoney(ledger.totals.debit), credit: signedMoney(ledger.totals.credit), balance: signedMoney(ledger.closingBalance) }
      : null;
  });
  protected readonly accountLabel = computed(() => {
    const account = this.ledger()?.account;
    return account ? `${account.code} · ${account.name}` : '';
  });
  /** An aggregate account carries its sub-accounts' movements. */
  protected readonly aggregate = computed(() => this.ledger()?.account.isPostable === false);

  private request: Subscription | null = null;
  private accountsFailed = false;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
    const params = this.route.snapshot.queryParamMap;
    const year = today().slice(0, 4);
    this.accountId.set(params.get('account'));
    this.range.set({ from: params.get('from') ?? `${year}-01-01`, to: params.get('to') ?? today() });
    const partyId = params.get('partyId');
    const partyType = params.get('partyType');
    if (partyId && partyType) this.partyKey.set(`${partyType}:${partyId}`);
    this.costCenterId.set(params.get('costCenter'));
    this.page.set(Math.max(1, Number(params.get('page')) || 1));

    this.loadLookups();
    this.load();
  }

  private loadLookups() {
    this.api.accounts().subscribe({
      next: (list: AccountItem[]) => {
        this.accountsFailed = false;
        this.accounts.set(list.map((account) => ({ id: account.id, code: account.code, name: account.name, postable: account.isPostable, inactive: account.status !== 'ACTIVE' })));
      },
      // without the chart the account cannot be chosen: say so instead of an empty list
      error: (err: unknown) => {
        this.accountsFailed = true;
        this.fail(problemOf(err));
      },
    });
    this.api.parties().subscribe({
      next: (list: PartyOption[]) =>
        this.parties.set(list.map((party) => ({ value: `${party.type}:${party.id}`, label: `${party.type === 'CUSTOMER' ? 'Cliente' : 'Proveedor'} · ${party.name}${party.document ? ` (${party.document})` : ''}` }))),
      error: () => undefined,
    });
    this.api.costCenters().subscribe({
      next: (list: CostCenterItem[]) => this.costCenters.set(list.filter((center) => center.status === 'ACTIVE').map((center) => ({ value: center.id, label: `${center.code} · ${center.name}` }))),
      error: () => undefined,
    });
  }

  protected setAccount(id: string | null) {
    this.accountId.set(id);
    this.refilter();
  }

  protected setRange(range: DateRangeValue) {
    this.range.set(range);
    if (range.from && range.to) this.refilter();
  }

  protected setParty(key: unknown) {
    this.partyKey.set(typeof key === 'string' ? key : null);
    this.refilter();
  }

  protected setCostCenter(id: unknown) {
    this.costCenterId.set(typeof id === 'string' ? id : null);
    this.refilter();
  }

  protected clearFilters() {
    this.partyKey.set(null);
    this.costCenterId.set(null);
    this.refilter();
  }

  protected setPage(page: number) {
    this.page.set(page);
    this.syncUrl();
    this.load();
  }

  protected openVoucher(entryId: string) {
    this.voucherId.set(entryId);
    this.voucherOpen.set(true);
  }

  protected entryIdOf(rowId: string): string {
    return rowId.split(':')[0] as string;
  }

  protected isMovement(rowId: string): boolean {
    return rowId !== OPENING_ROW_ID;
  }

  protected reload() {
    // a failed chart of accounts leaves the picker empty: ask for it again too
    if (this.accountsFailed) this.loadLookups();
    this.load();
  }

  protected export(format: 'xlsx' | 'pdf') {
    const query = this.query();
    if (!query || this.exporting()) return;
    this.exporting.set(format);
    this.exportError.set(null);
    this.api.exportLedger({ ...query, page: undefined, pageSize: undefined }, format).subscribe({
      next: (blob) => {
        this.exporting.set(null);
        saveBlob(blob, `libro-mayor-${this.ledger()?.account.code ?? 'cuenta'}.${format}`);
        this.toast.success('El libro mayor se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(null);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private refilter() {
    this.page.set(1);
    this.syncUrl();
    this.load();
  }

  private query(): LedgerQuery | null {
    const accountId = this.accountId();
    const { from, to } = this.range();
    if (!accountId || !from || !to) return null;
    const [partyType, partyId] = (this.partyKey() ?? '').split(':');
    return {
      accountId,
      from,
      to,
      partyType: partyId ? (partyType as LedgerQuery['partyType']) : undefined,
      partyId: partyId || undefined,
      costCenterId: this.costCenterId() ?? undefined,
      page: this.page(),
      pageSize: this.pageSize,
    };
  }

  private load() {
    this.request?.unsubscribe();
    const query = this.query();
    if (!query) {
      this.ledger.set(null);
      this.state.set('idle');
      return;
    }
    this.state.set('loading');
    this.request = this.api.ledger(query).subscribe({
      next: (response) => {
        this.ledger.set(response);
        this.state.set('ready');
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  private fail(problem: ReturnType<typeof problemOf>) {
    this.errorMessage.set(accountingMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }

  /** The filters in the URL: a link or a reload shows the same ledger. */
  private syncUrl() {
    const [partyType, partyId] = (this.partyKey() ?? '').split(':');
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        account: this.accountId(),
        from: this.range().from,
        to: this.range().to,
        partyType: partyId ? partyType : null,
        partyId: partyId || null,
        costCenter: this.costCenterId(),
        page: this.page() > 1 ? this.page() : null,
      },
    });
  }
}
