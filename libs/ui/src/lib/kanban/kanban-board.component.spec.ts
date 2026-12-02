import { CdkDropListGroup } from '@angular/cdk/drag-drop';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { KanbanBoardComponent } from './kanban-board.component';
import { KanbanColumnComponent } from './kanban-column.component';

@Component({
  imports: [KanbanBoardComponent, KanbanColumnComponent],
  template: `
    <rs-kanban-board>
      <rs-kanban-column columnId="A" label="Uno" />
      <rs-kanban-column columnId="B" label="Dos" />
    </rs-kanban-board>
  `,
})
class HostComponent {}

describe('KanbanBoardComponent', () => {
  it('lays its columns side by side and connects their drop lists in one group', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const board = fixture.debugElement.query(By.directive(KanbanBoardComponent));
    expect(board.injector.get(CdkDropListGroup)).toBeTruthy();
    expect(fixture.debugElement.queryAll(By.directive(KanbanColumnComponent))).toHaveLength(2);
  });
});
