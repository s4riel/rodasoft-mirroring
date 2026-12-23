import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

export interface SpecListItem {
  label: string;
  value: string;
  /** plain-language explanation; none is shown when null */
  help?: string | null;
}

/**
 * Technical specifications with a plain explanation under each one. The `advanced` ones sit in a native `<details>`, so they are in
 * the server-rendered HTML (search engines read them) and open without JavaScript.
 */
@Component({
  selector: 'rs-spec-list',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './spec-list.component.html',
  styleUrl: './spec-list.component.scss',
})
export class SpecListComponent {
  readonly essential = input<readonly SpecListItem[]>([]);
  readonly advanced = input<readonly SpecListItem[]>([]);
  readonly advancedLabel = input('Ver datos técnicos');
}
