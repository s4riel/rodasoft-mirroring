import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, contentChildren, ElementRef, inject, input, model, output, signal } from '@angular/core';
import { DocTableCell, DocTableColumn, DocTableStatus } from '../doc-table/doc-table.component';
import { IconComponent } from '../icon/icon.component';
import { StatusPillComponent } from '../status-pill/status-pill.component';
import { TreeTableCellDirective } from './tree-table-cell.directive';

/** A row of the tree: `parentId` points to another row's `id`, `null` (or an id that is not in the list) makes it a root. */
export interface TreeTableRow {
  id: string;
  parentId: string | null;
  /** Accessible name of the row (the toggle button reads it). */
  label?: string;
  /** Drawn faded, for an inactive record. */
  dimmed?: boolean;
  cells: Record<string, DocTableCell>;
}

/** A row once the tree is flattened: its depth (0 for a root) and whether it has children. */
export interface TreeTableNode extends TreeTableRow {
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
  /** Rows under the same parent, and this row's place among them (1-based): `aria-setsize` and `aria-posinset`. */
  setSize: number;
  posInSet: number;
}

/** The ids of the rows that have children: what "expand all" puts in `expanded`. */
export function treeParentIds(rows: readonly Pick<TreeTableRow, 'id' | 'parentId'>[]): string[] {
  const parents = new Set(rows.map((row) => row.parentId).filter((id): id is string => id !== null));
  return rows.filter((row) => parents.has(row.id)).map((row) => row.id);
}

/**
 * Not in Figma yet (add to the Design System): a table whose rows form a tree, with an indented first column, a toggle per parent row and the cell types of
 * `rs-doc-table` (text, code, number, status, custom). `rows` come in the order they are drawn among siblings; `expanded` (two-way) holds the open parents.
 * Keyboard (roving tabindex over the rows, one tab stop): ArrowDown / ArrowUp move between the visible rows, ArrowRight opens a closed parent or goes to its first child,
 * ArrowLeft closes an open parent or goes to the parent row, Home / End go to the first / last row, Enter emits `rowActivated`. Labels (`expandLabel`, `collapseLabel`,
 * `emptyLabel`) come from the screen.
 */
@Component({
  selector: 'rs-tree-table',
  imports: [IconComponent, NgTemplateOutlet, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './tree-table.component.html',
  styleUrl: './tree-table.component.scss',
})
export class TreeTableComponent {
  readonly columns = input.required<readonly DocTableColumn[]>();
  readonly rows = input.required<readonly TreeTableRow[]>();
  /** Ids of the open parent rows (two-way). */
  readonly expanded = model<readonly string[]>([]);
  /** The column that carries the indentation and the toggle; the first one when omitted. */
  readonly treeColumn = input<string | null>(null);
  readonly tableLabel = input('');
  readonly emptyLabel = input('');
  /** Accessible names of the toggle: followed by the row's label. */
  readonly expandLabel = input('');
  readonly collapseLabel = input('');

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Emits the id of the row where Enter was pressed. */
  readonly rowActivated = output<string>();
  /** The row that holds the tab stop. */
  private readonly activeId = signal<string | null>(null);

  protected readonly templates = contentChildren(TreeTableCellDirective);
  private readonly templateByKey = computed(() => new Map(this.templates().map((t) => [t.key(), t.template])));
  protected readonly firstKey = computed(() => this.treeColumn() ?? this.columns()[0]?.key ?? '');

  /** The rows in tree order, hiding those under a closed parent. */
  protected readonly visible = computed<TreeTableNode[]>(() => {
    const rows = this.rows();
    const known = new Set(rows.map((row) => row.id));
    const children = new Map<string | null, TreeTableRow[]>();
    for (const row of rows) {
      const parent = row.parentId !== null && known.has(row.parentId) && row.parentId !== row.id ? row.parentId : null;
      const siblings = children.get(parent) ?? [];
      siblings.push(row);
      children.set(parent, siblings);
    }
    const open = new Set(this.expanded());
    const out: TreeTableNode[] = [];
    const visit = (parent: string | null, depth: number, seen: ReadonlySet<string>): void => {
      const siblings = children.get(parent) ?? [];
      for (const [index, row] of siblings.entries()) {
        if (seen.has(row.id)) continue; // a cycle in the data never loops
        const hasChildren = (children.get(row.id)?.length ?? 0) > 0;
        const isOpen = hasChildren && open.has(row.id);
        out.push({ ...row, depth, hasChildren, expanded: isOpen, setSize: siblings.length, posInSet: index + 1 });
        if (isOpen) visit(row.id, depth + 1, new Set(seen).add(row.id));
      }
    };
    visit(null, 0, new Set());
    return out;
  });

  /** The id that holds the tab stop: the last row that had focus while it is still visible, else the first. */
  protected readonly tabStopId = computed(() => {
    const rows = this.visible();
    const active = this.activeId();
    return rows.find((row) => row.id === active)?.id ?? rows[0]?.id ?? null;
  });

  protected templateOf(key: string) {
    return this.templateByKey().get(key) ?? null;
  }

  protected isRight(column: DocTableColumn): boolean {
    return column.align ? column.align === 'end' : (column.type ?? 'text') === 'number';
  }

  protected statusOf(cell: DocTableCell | undefined): DocTableStatus | null {
    return cell !== null && typeof cell === 'object' ? cell : null;
  }

  protected textOf(cell: DocTableCell | undefined): string {
    return cell === null || cell === undefined || typeof cell === 'object' ? '' : String(cell);
  }

  protected toggle(node: TreeTableNode): void {
    this.setOpen(node.id, !node.expanded);
  }

  protected onKey(event: KeyboardEvent, node: TreeTableNode): void {
    if (!node.hasChildren) return;
    if (event.key === 'ArrowRight' && !node.expanded) {
      event.preventDefault();
      this.setOpen(node.id, true);
    } else if (event.key === 'ArrowLeft' && node.expanded) {
      event.preventDefault();
      this.setOpen(node.id, false);
    }
  }

  protected onFocusIn(node: TreeTableNode): void {
    this.activeId.set(node.id);
  }

  /** Keyboard of a row; keys pressed on a control inside the row (the toggle, a menu button) are left to that control. */
  protected onRowKey(event: KeyboardEvent, node: TreeTableNode): void {
    if (event.target !== event.currentTarget) return;
    const rows = this.visible();
    const index = rows.findIndex((row) => row.id === node.id);
    let target: number | null = null;
    switch (event.key) {
      case 'ArrowDown':
        target = Math.min(index + 1, rows.length - 1);
        break;
      case 'ArrowUp':
        target = Math.max(index - 1, 0);
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = rows.length - 1;
        break;
      case 'ArrowRight':
        if (node.hasChildren && !node.expanded) this.setOpen(node.id, true);
        else if (node.hasChildren) target = index + 1;
        break;
      case 'ArrowLeft':
        if (node.hasChildren && node.expanded) this.setOpen(node.id, false);
        else if (node.parentId !== null) {
          const parent = rows.findIndex((row) => row.id === node.parentId);
          if (parent >= 0) target = parent;
        }
        break;
      case 'Enter':
        this.rowActivated.emit(node.id);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (target !== null && target !== index) this.focusRow(rows[target]?.id);
  }

  private focusRow(id: string | undefined): void {
    if (!id) return;
    this.activeId.set(id);
    Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('tbody tr'))
      .find((row) => row.dataset['id'] === id)
      ?.focus();
  }

  private setOpen(id: string, open: boolean): void {
    const current = this.expanded();
    if (open === current.includes(id)) return;
    this.expanded.set(open ? [...current, id] : current.filter((entry) => entry !== id));
  }
}
