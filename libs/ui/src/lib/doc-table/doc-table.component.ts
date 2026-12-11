import { NgTemplateOutlet } from '@angular/common';
import { booleanAttribute, ChangeDetectionStrategy, Component, computed, contentChildren, inject, input, model, output } from '@angular/core';
import { CheckboxComponent } from '../checkbox/checkbox.component';
import { IconName } from '../icon/icons';
import { BreakpointService } from '../layout/breakpoint.service';
import { StatusPillComponent, Status } from '../status-pill/status-pill.component';
import { TooltipDirective } from '../tooltip/tooltip.directive';
import { DocTableCellDirective } from './doc-table-cell.directive';

/** Figma Table/Cell Type: Code and Number are monospaced and Number sits on the right; Status is a StatusPill. */
export type DocTableCellType = 'text' | 'code' | 'number' | 'status' | 'custom';

export interface DocTableColumn {
  key: string;
  label: string;
  type?: DocTableCellType;
  /** Alignment; numbers sit on the right by default, everything else on the left. */
  align?: 'start' | 'end';
  /** CSS width of the column (e.g. `12rem`); fluid when omitted. */
  width?: string;
  /** Mobile card layout: this column is the card title (default: the first column). */
  primary?: boolean;
  /** Mobile card layout: this column is the card subtitle. */
  secondary?: boolean;
  /** Mobile card layout: this column (usually a `custom` cell with the row actions) sits at the top right of the card, without label. */
  action?: boolean;
  /** Hides the column below this breakpoint: `md` (phones) or `lg` (phones and portrait tablets). */
  hideBelow?: 'md' | 'lg';
}

/** Below `md`: `cards` turns each row into a card (title, subtitle, up to 3 label/value pairs and the status); `scroll` keeps the table with horizontal scroll. */
export type DocTableMobileLayout = 'cards' | 'scroll';

/** Value of a `status` cell. `tooltip` adds the full explanation on hover and focus. */
export interface DocTableStatus {
  label: string;
  status: Status;
  icon?: IconName;
  tooltip?: string;
}

export type DocTableCell = string | number | DocTableStatus | null;

export interface DocTableRow {
  id: string;
  /** Accessible name of the row's selection checkbox (e.g. the product code); falls back to the id. */
  label?: string;
  cells: Record<string, DocTableCell>;
}

export type DocTableSize = 'md' | 'lg';

/** Most label/value pairs a card shows besides title, subtitle, status and actions. */
const CARD_MAX_PAIRS = 3;

/**
 * Figma: DocTable (Header, Row, TotalRow, Footer). Generic read-only table with a column definition, typed cells,
 * custom cell templates (`rsDocCell`), an optional total row and a footer slot (`[slot=footer]`) for the range text and
 * the pagination. `size` picks the row height: `lg` is the 72 px of the Figma DocTable, `md` the 52 px of Table/Cell.
 * With `selectable` the first column is a checkbox per row (Figma table checkbox variant): `selectedIds` is two-way, and
 * once `maxSelected` rows are checked the others are disabled and show `maxSelectedLabel` as a tooltip.
 * Responsive: below `md` rows become cards (`mobileLayout="cards"`, the default; see the column metadata `primary`, `secondary`, `action`, `hideBelow`),
 * or the table scrolls horizontally with a sticky first column (`mobileLayout="scroll"`, also used between `md` and `lg` when columns do not fit).
 * With `rowClickable` the whole row/card emits `rowClick` (links and buttons inside keep their own behavior).
 * Labels and texts come from the screen.
 */
@Component({
  selector: 'rs-doc-table',
  imports: [CheckboxComponent, NgTemplateOutlet, StatusPillComponent, TooltipDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-size]': 'size()', '[attr.data-cards]': 'cardsMode() ? "" : null' },
  templateUrl: './doc-table.component.html',
  styleUrl: './doc-table.component.scss',
})
export class DocTableComponent {
  readonly columns = input.required<readonly DocTableColumn[]>();
  readonly rows = input.required<readonly DocTableRow[]>();
  /** Cells of the total row, by column key; the row is hidden when omitted. */
  readonly totals = input<Record<string, DocTableCell> | null>(null);
  readonly size = input<DocTableSize>('lg');
  /** Accessible name of the table. */
  readonly tableLabel = input('');
  /** Message shown when there are no rows; without it an empty table shows no row at all. */
  readonly emptyLabel = input('');
  /** Adds the checkbox column. */
  readonly selectable = input(false, { transform: booleanAttribute });
  /** Ids of the checked rows (two-way). */
  readonly selectedIds = model<readonly string[]>([]);
  /** Most rows that can be checked at once; unlimited when omitted. */
  readonly maxSelected = input<number | null>(null);
  /** Tooltip of the checkboxes disabled by `maxSelected`. */
  readonly maxSelectedLabel = input('');
  /** Hidden header text of the checkbox column. */
  readonly selectionHeader = input('');
  /** What happens below `md`. */
  readonly mobileLayout = input<DocTableMobileLayout>('cards');
  /** Makes the whole row (or card) clickable; emits `rowClick`. */
  readonly rowClickable = input(false, { transform: booleanAttribute });
  readonly rowClick = output<DocTableRow>();

  private readonly breakpoints = inject(BreakpointService);
  protected readonly cardsMode = computed(() => this.mobileLayout() === 'cards' && this.breakpoints.isMobile());

  /** Roles of the columns in the card layout. */
  protected readonly cardLayout = computed(() => {
    const columns = this.columns().filter((c) => c.hideBelow === undefined);
    const actions = columns.filter((c) => c.action);
    const rest = columns.filter((c) => !c.action);
    const primary = rest.find((c) => c.primary) ?? rest.find((c) => this.typeOf(c) !== 'status') ?? null;
    const secondary = rest.find((c) => c.secondary && c !== primary) ?? null;
    const status = rest.find((c) => this.typeOf(c) === 'status' && c !== primary && c !== secondary) ?? null;
    const pairs = rest.filter((c) => c !== primary && c !== secondary && c !== status).slice(0, CARD_MAX_PAIRS);
    return { primary, secondary, status, actions, pairs };
  });

  protected readonly templates = contentChildren(DocTableCellDirective);
  private readonly templateByKey = computed(() => new Map(this.templates().map((t) => [t.key(), t.template])));

  protected templateOf(key: string) {
    return this.templateByKey().get(key) ?? null;
  }

  private readonly selectedSet = computed(() => new Set(this.selectedIds()));

  protected isSelected(id: string): boolean {
    return this.selectedSet().has(id);
  }

  /** A row that is not checked cannot be once the limit is reached. */
  protected isBlocked(id: string): boolean {
    const max = this.maxSelected();
    return max !== null && !this.isSelected(id) && this.selectedSet().size >= max;
  }

  protected toggle(id: string, checked: boolean): void {
    if (checked === this.isSelected(id) || (checked && this.isBlocked(id))) return;
    this.selectedIds.set(checked ? [...this.selectedIds(), id] : this.selectedIds().filter((x) => x !== id));
  }

  protected onRowClick(event: Event, row: DocTableRow): void {
    if (!this.rowClickable()) return;
    if ((event.target as HTMLElement).closest('a, button, input, select, textarea, rs-checkbox, rs-row-action, rs-row-menu')) return;
    this.rowClick.emit(row);
  }

  protected onRowKeydown(event: KeyboardEvent, row: DocTableRow): void {
    if (!this.rowClickable() || event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.rowClick.emit(row);
    }
  }

  protected colspan(): number {
    return this.columns().length + (this.selectable() ? 1 : 0);
  }

  protected typeOf(column: DocTableColumn): DocTableCellType {
    return column.type ?? 'text';
  }

  protected isRight(column: DocTableColumn): boolean {
    return column.align ? column.align === 'end' : this.typeOf(column) === 'number';
  }

  protected statusOf(cell: DocTableCell | undefined): DocTableStatus | null {
    return cell !== null && typeof cell === 'object' ? cell : null;
  }

  protected textOf(cell: DocTableCell | undefined): string {
    return cell === null || cell === undefined || typeof cell === 'object' ? '' : String(cell);
  }
}
