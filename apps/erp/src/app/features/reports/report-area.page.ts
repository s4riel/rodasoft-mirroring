import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

/** One area of the reports (Ventas, Inventario, Fiscal): the outlet of its active report. The reports menu of the section lists its pages. */
@Component({
  selector: 'rs-report-area-page',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<router-outlet />`,
  styles: `:host { display: block; }`,
})
export class ReportAreaPage {}
