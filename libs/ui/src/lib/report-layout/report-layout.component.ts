import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { EmptyStateComponent } from '../empty-state/empty-state.component';
import { IconComponent } from '../icon/icon.component';
import { NoteComponent } from '../note/note.component';
import { SkeletonComponent } from '../skeleton/skeleton.component';

export type ReportLayoutState = 'loading' | 'ready' | 'empty' | 'error';

/**
 * The frame every report shares: actions (export), filters, KPIs, one chart and the table, with the loading, empty and error states
 * drawn once here. Fill the slots with `slot="actions" | "filters" | "kpis" | "chart" | "table"`; the filters and the actions stay in
 * every state so the user can change the range of an empty report or retry a failed one.
 *
 *   <rs-report-layout [state]="state()" [generatedAt]="generatedAt()" emptyTitle="No hay ventas en el rango" (retry)="load()">
 *     <rs-export-menu slot="actions" … />
 *     <div slot="filters">…</div>
 *     <div slot="kpis">…</div>
 *   </rs-report-layout>
 *
 * The footer says when the figures were computed: "Datos al 17/12/2026 10:30 · Montos en Bs".
 */
@Component({
  selector: 'rs-report-layout',
  imports: [ButtonComponent, EmptyStateComponent, IconComponent, NoteComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-state]': 'state()', '[attr.aria-busy]': "state() === 'loading' || null" },
  templateUrl: './report-layout.component.html',
  styleUrl: './report-layout.component.scss',
})
export class ReportLayoutComponent {
  readonly state = input<ReportLayoutState>('ready');
  /** ISO instant the figures were computed; the footer is hidden without it. */
  readonly generatedAt = input<string | null>(null);
  readonly emptyTitle = input('No hay datos en este rango');
  readonly emptyDescription = input('Prueba con otro período u otra sucursal.');
  readonly errorTitle = input('No pudimos cargar el reporte');
  /** Why it failed, when the API said. */
  readonly errorMessage = input('');
  /** Visible texts, Spanish by default. */
  readonly retryLabel = input('Reintentar');
  readonly dataAsOfLabel = input('Datos al');
  readonly currencyNote = input('Montos en Bs');
  readonly loadingLabel = input('Cargando el reporte');
  /** Heading of the chart panel ("Top 8 por venta neta"); without it the panel has no title row. */
  readonly chartTitle = input('');
  /** Heading over the table ("Detalle"). */
  readonly tableTitle = input('');
  /** Offers "Reintentar" on the error; off for an error that trying again cannot fix (no permission). */
  readonly retryable = input(true);
  /** The user asked to try again after an error. */
  readonly retry = output<void>();

  protected readonly skeletonCards = [0, 1, 2, 3];
  protected readonly skeletonRows = [0, 1, 2, 3, 4];

  /** `dd/mm/aaaa hh:mm` in the business timezone (La Paz). */
  protected readonly stamp = computed(() => {
    const iso = this.generatedAt();
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('es-BO', {
      timeZone: 'America/La_Paz',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
    return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
  });
}
