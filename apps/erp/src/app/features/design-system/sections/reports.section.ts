import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import {
  BarChartComponent,
  BarChartItem,
  DateRangePickerComponent,
  DateRangePreset,
  DateRangeValue,
  ExportMenuComponent,
  KpiCardComponent,
  LineChartComponent,
  LinePoint,
  ReportLayoutComponent,
  ReportLayoutState,
  ShareBarComponent,
  ShareSegment,
} from '@rodasoft/ui';

const bs = (value: number) => `Bs ${value.toLocaleString('es-BO', { minimumFractionDigits: 2 })}`;

/** Showcase "Reportes": the report frame, the charts, the export menu and the date presets of the reports section (block A). */
@Component({
  selector: 'rs-reports-section',
  imports: [BarChartComponent, DateRangePickerComponent, ExportMenuComponent, KpiCardComponent, LineChartComponent, ReportLayoutComponent, ShareBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="rs-text-display-h3">Reportes</h2>

    <h3>rs-report-layout (estados)</h3>
    @for (state of states; track state) {
      <p class="label">state="{{ state }}"</p>
      <rs-report-layout [state]="state" generatedAt="2026-12-17T14:30:00Z" emptyTitle="No hay ventas en este rango" errorMessage="El servidor no respondió.">
        <rs-date-range-picker slot="filters" ariaLabel="Rango" [presets]="presets" [(value)]="range" today="2026-12-17" />
        <rs-export-menu slot="actions" [print]="true" />
        <rs-kpi-card slot="kpis" label="Ventas" value="Bs 12.800,00" trend="positive" note="+12 % vs. período anterior" />
        <rs-kpi-card slot="kpis" label="Transacciones" value="84" />
        <rs-kpi-card slot="kpis" label="Ticket promedio" value="Bs 152,38" trend="negative" note="−3 % vs. período anterior" />
        <rs-kpi-card slot="kpis" label="Descuentos" value="Bs 420,00" />
        <rs-bar-chart slot="chart" [items]="ranking" subject="Ventas por sucursal" />
        <p slot="table">La tabla va aquí.</p>
      </rs-report-layout>
    }

    <h3>rs-bar-chart</h3>
    <div class="grid">
      <div class="card"><p class="label">horizontal</p><rs-bar-chart [items]="ranking" subject="Ventas por sucursal" /></div>
      <div class="card"><p class="label">horizontal con período anterior</p><rs-bar-chart [items]="rankingCompare" subject="Ventas por sucursal" /></div>
      <div class="card"><p class="label">vertical</p><rs-bar-chart orientation="vertical" [items]="months" subject="Ventas por mes" [valueFormat]="short" /></div>
      <div class="card"><p class="label">vertical con período anterior, color 3</p><rs-bar-chart orientation="vertical" [color]="3" [items]="monthsCompare" subject="Ventas por mes" [valueFormat]="short" /></div>
    </div>

    <h3>rs-line-chart</h3>
    <div class="grid">
      <div class="card"><p class="label">una serie</p><rs-line-chart [points]="days" subject="Ventas por día" [valueFormat]="short" /></div>
      <div class="card"><p class="label">con período anterior punteado</p><rs-line-chart [points]="days" [compare]="previousDays" subject="Ventas por día" [valueFormat]="short" /></div>
    </div>

    <h3>rs-share-bar</h3>
    <div class="card"><rs-share-bar [segments]="methods" subject="Ventas por medio de pago" /></div>

    <h3>rs-export-menu</h3>
    <div class="row">
      <rs-export-menu />
      <rs-export-menu [print]="true" />
      <rs-export-menu [loading]="true" />
      <rs-export-menu [disabled]="true" />
    </div>

    <h3>rs-date-range-picker con presets de reportes</h3>
    <rs-date-range-picker ariaLabel="Rango" placeholder="Rango" [presets]="presets" [(value)]="range" today="2026-12-17" />
  `,
  styles: `
    :host { display: grid; gap: var(--space-4); }
    h3 { margin: var(--space-4) 0 0; }
    .label { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(var(--size-card-md), 1fr)); }
    .card { padding: var(--space-4); background: var(--bg-surface); border: var(--stroke-default) solid var(--border-default); border-radius: var(--radius-lg); }
    .row { display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: flex-start; }
  `,
})
export class ReportsSection {
  protected readonly states: ReportLayoutState[] = ['ready', 'loading', 'empty', 'error'];
  protected readonly presets: DateRangePreset[] = ['today', 'this-week', 'this-month', 'previous-month', 'this-year'];
  protected readonly range = signal<DateRangeValue>({ from: '2026-12-01', to: '2026-12-17' });
  protected readonly short = (value: number) => (value >= 1000 ? `${value / 1000}k` : String(value));

  protected readonly ranking: BarChartItem[] = [
    { label: 'Cochabamba', value: 7200, display: bs(7200) },
    { label: 'La Paz', value: 3600, display: bs(3600) },
    { label: 'Santa Cruz', value: 2000, display: bs(2000) },
  ];
  protected readonly rankingCompare: BarChartItem[] = [
    { label: 'Cochabamba', value: 7200, display: bs(7200), compare: 6100, compareDisplay: bs(6100) },
    { label: 'La Paz', value: 3600, display: bs(3600), compare: 4000, compareDisplay: bs(4000) },
    { label: 'Santa Cruz', value: 2000, display: bs(2000), compare: 1500, compareDisplay: bs(1500) },
  ];
  protected readonly months: BarChartItem[] = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun'].map((label, i) => ({ label, value: [4200, 3800, 5200, 4700, 6100, 5600][i] as number }));
  protected readonly monthsCompare: BarChartItem[] = this.months.map((item, i) => ({ ...item, compare: [3900, 4100, 4600, 4400, 5000, 5300][i] as number }));
  protected readonly days: LinePoint[] = Array.from({ length: 14 }, (_, i) => ({ label: `${String(i + 1).padStart(2, '0')}/12`, value: 800 + ((i * 377) % 900) }));
  protected readonly previousDays: LinePoint[] = this.days.map((point, i) => ({ label: point.label, value: 700 + ((i * 251) % 800) }));
  protected readonly methods: ShareSegment[] = [
    { key: 'cash', label: 'Efectivo', value: 6400, display: bs(6400) },
    { key: 'digital', label: 'QR y tarjeta', value: 4480, display: bs(4480) },
    { key: 'credit', label: 'Crédito', value: 1920, display: bs(1920) },
  ];
}
