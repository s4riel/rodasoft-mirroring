import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import type { TaxForm } from '@rodasoft/domain';
import { PageHeaderComponent, TabComponent, TabsComponent } from '@rodasoft/ui';
import { BankingRiskSection } from './banking-risk.section';
import { TaxCalendarSection } from './tax-calendar.section';
import { WithholdingsSection } from './withholdings.section';

/** CN-40 · Taxes: the calendar of obligations, the IVA and IT returns, the IUE, the withholdings and the banking control (HU-CON-24 to 28). */
@Component({
  selector: 'rs-taxes-page',
  imports: [BankingRiskSection, PageHeaderComponent, TabComponent, TabsComponent, TaxCalendarSection, WithholdingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './taxes.page.html',
  styleUrl: './taxes.scss',
})
export class TaxesPage {
  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Impuestos' }];
  protected readonly tab = signal<string | undefined>('calendar');
  protected readonly vatForms: readonly TaxForm[] = ['F200', 'F400'];
  protected readonly iueForms: readonly TaxForm[] = ['F500'];
}
