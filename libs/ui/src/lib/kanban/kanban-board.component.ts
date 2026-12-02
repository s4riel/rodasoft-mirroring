import { CdkDropListGroup } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * A board of columns whose cards move between them (HU-CRM-02). It only lays the `rs-kanban-column`s side by side and connects their drop
 * lists, so a card dragged out of one can be dropped in any other. Cards, labels and counts come from the screen; the keyboard alternative to
 * dragging (a "Mover a…" menu on each card) is the screen's too, because it needs the card's own actions.
 *
 * Not in the Figma Design System yet: estimated from the CRM frames (docs/ui-library.md).
 */
@Component({
  selector: 'rs-kanban-board',
  hostDirectives: [CdkDropListGroup],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './kanban-board.component.html',
  styleUrl: './kanban-board.component.scss',
})
export class KanbanBoardComponent {}
