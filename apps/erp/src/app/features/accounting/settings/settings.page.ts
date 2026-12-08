import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { PageHeaderComponent, TabComponent, TabsComponent } from '@rodasoft/ui';
import { CostCentersSection } from './cost-centers.section';
import { ExchangeRatesSection } from './exchange-rates.section';
import { MappingsSection } from './mappings.section';

/** CN-06 / CN-07 · Accounting setup: the account each operation uses, the cost centers and the exchange rate (HU-CON-09). */
@Component({
  selector: 'rs-accounting-settings-page',
  imports: [CostCentersSection, ExchangeRatesSection, MappingsSection, PageHeaderComponent, TabComponent, TabsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.page.html',
  styleUrl: '../accounting-list.scss',
})
export class AccountingSettingsPage {
  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Configuración' }];
  protected readonly tab = signal<string | undefined>('mappings');
}
