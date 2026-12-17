import { booleanAttribute, ChangeDetectionStrategy, Component, input, output } from '@angular/core';

export type SettingRowSize = 'auto' | 'sm' | 'md' | 'lg';

let nextId = 0;

/**
 * One setting of a settings screen. The plain-language `label` and a one-line `description` go on
 * the left, the projected control on the right, sized to its type (`size`: `auto` for a switch, `sm` for a short number, `md` for a select or a
 * short text, `lg` for a long text); below `md` the control goes under the text. `unit` is the suffix of a number ("días", "Bs").
 * Pass `inputId` of the projected control to bind the label to it; without it (a group of checkboxes) the control is a labelled group.
 * `modified` highlights a value that differs from the default and shows `defaultText` with the restore button (`restore`); `dirty` marks an
 * edit that was not saved yet. The texts come from the app (Spanish copy).
 *   <rs-setting-row label="Cuánto dura una cotización" description="…" inputId="p-days" unit="días" size="sm"><input rsInput id="p-days" /></rs-setting-row>
 */
@Component({
  selector: 'rs-setting-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.modified]': 'modified()', '[class.dirty]': 'dirty()' },
  templateUrl: './setting-row.component.html',
  styleUrl: './setting-row.component.scss',
})
export class SettingRowComponent {
  readonly label = input.required<string>();
  readonly description = input('');
  /** `id` of the projected control; binds the label to it. */
  readonly inputId = input('');
  readonly unit = input('');
  readonly size = input<SettingRowSize>('md');
  /** The value differs from the default: highlighted, with the default and the restore button. */
  readonly modified = input(false, { transform: booleanAttribute });
  /** The text of the default value, e.g. "Por defecto: 500". */
  readonly defaultText = input('');
  readonly restoreLabel = input('');
  /** Whether the person may restore the default (permission). */
  readonly canRestore = input(true, { transform: booleanAttribute });
  /** There is an edit that was not saved yet. */
  readonly dirty = input(false, { transform: booleanAttribute });
  readonly dirtyLabel = input('');
  readonly restore = output<void>();

  protected readonly labelId = `rs-setting-label-${nextId}`;
  protected readonly descriptionId = `rs-setting-description-${nextId++}`;
}
