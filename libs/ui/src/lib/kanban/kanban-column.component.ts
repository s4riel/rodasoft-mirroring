import { CdkDragDrop, CdkDropList } from '@angular/cdk/drag-drop';
import { booleanAttribute, ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

/** A card dropped in a column: which one, where it came from, where it went and at what position. */
export interface KanbanMove {
  id: string;
  from: string;
  to: string;
  index: number;
}

/**
 * One column of a `rs-kanban-board`: a header (label and count) over a list of cards that the screen projects, each one a `cdkDrag` with its id
 * as `[cdkDragData]`. The column itself is the drop list (a host directive), so the projected cards belong to it. Dropping a card in another
 * column emits `moved`; dropping it in its own column only reorders and emits nothing, since a card has no manual order here.
 */
@Component({
  selector: 'rs-kanban-column',
  hostDirectives: [{ directive: CdkDropList, inputs: ['cdkDropListData: columnId', 'cdkDropListDisabled: disabled'] }],
  host: { role: 'group', '[attr.aria-label]': 'label()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './kanban-column.component.html',
  styleUrl: './kanban-column.component.scss',
})
export class KanbanColumnComponent {
  private readonly list = inject<CdkDropList<string>>(CdkDropList);

  /** Identifier of the column (the stage). */
  readonly columnId = input.required<string>();
  readonly label = input.required<string>();
  readonly count = input(0);
  /** Accessible name of the count ("3 oportunidades"); the screen writes it in its language. */
  readonly countLabel = input('');
  /** A column nothing can be dropped on (and its cards stay put when dragged out of it only if the screen disables them). */
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly moved = output<KanbanMove>();

  constructor() {
    this.list.dropped.pipe(takeUntilDestroyed()).subscribe((event: CdkDragDrop<string, string, string>) => {
      if (event.previousContainer === event.container) return;
      this.moved.emit({ id: String(event.item.data), from: String(event.previousContainer.data), to: String(event.container.data), index: event.currentIndex });
    });
  }
}

