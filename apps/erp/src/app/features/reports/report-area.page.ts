import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterOutlet } from '@angular/router';
import { SubNavComponent, type SubNavItem } from '@rodasoft/ui';

/** One area of the reports (Ventas, Inventario, Fiscal): the tabs of its reports and the active one. The reports come in the route `data`. */
@Component({
  selector: 'rs-report-area-page',
  imports: [RouterOutlet, SubNavComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<rs-sub-nav [items]="tabs()" label="Reportes del área" /><router-outlet />`,
  styles: `:host { display: block; } rs-sub-nav { display: block; margin-block-end: var(--space-4); }`,
})
export class ReportAreaPage {
  private readonly route = inject(ActivatedRoute);
  protected readonly tabs = computed<SubNavItem[]>(() => {
    const items = (this.route.snapshot.data['tabs'] ?? []) as readonly { label: string; path: string }[];
    return items.map((item) => ({ key: item.path, label: item.label, route: `/reports/${item.path}` }));
  });
}
