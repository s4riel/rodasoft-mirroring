import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { FiscalYearItem } from '@rodasoft/domain';
import { FieldComponent, PageHeaderComponent, SelectComponent, SelectOption, TabComponent, TabsComponent } from '@rodasoft/ui';
import { AccountingApi } from '../accounting-api.service';
import { today } from '../accounting-format';
import { BalanceSheetView } from './balance-sheet.view';
import { CashFlowView } from './cash-flow.view';
import { EquityChangesView } from './equity-changes.view';
import { IncomeStatementView } from './income-statement.view';

/**
 * CN-22..25 · The financial statements (HU-CON-19, 20, 21): the balance sheet and the income statement (each with its own date filters), the changes in
 * equity and the cash flow (both for one fiscal year, picked here).
 */
@Component({
  selector: 'rs-statements-page',
  imports: [BalanceSheetView, CashFlowView, EquityChangesView, FieldComponent, IncomeStatementView, PageHeaderComponent, SelectComponent, TabComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './statements.page.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './statements.scss'],
})
export class StatementsPage {
  private readonly api = inject(AccountingApi);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Estados financieros' }];
  protected readonly tab = signal<string | undefined>('balance-sheet');
  protected readonly fiscalYears = signal<readonly FiscalYearItem[]>([]);
  /** The fiscal year of the equity and cash flow statements: the current one until the user picks another. */
  protected readonly fiscalYearId = signal<string | undefined>(undefined);

  protected readonly yearOptions = computed<SelectOption<string>[]>(() => this.fiscalYears().map((year) => ({ value: year.id, label: `Gestión ${year.year}` })));
  protected readonly needsYear = computed(() => this.tab() === 'equity-changes' || this.tab() === 'cash-flow');

  constructor() {
    this.api.fiscalYears().subscribe({ next: (years) => {
        this.fiscalYears.set(years);
        const current = years.find((year) => today() >= year.startDate && today() <= year.endDate) ?? years[years.length - 1];
        if (current) this.fiscalYearId.set(current.id);
      },
      error: () => this.fiscalYears.set([]) });
  }

  protected setYear(id: unknown) {
    if (typeof id === 'string') this.fiscalYearId.set(id);
  }
}
