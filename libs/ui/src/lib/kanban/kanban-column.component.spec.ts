import { CdkDrag, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { KanbanBoardComponent } from './kanban-board.component';
import { KanbanColumnComponent, type KanbanMove } from './kanban-column.component';

@Component({
  imports: [KanbanBoardComponent, KanbanColumnComponent, CdkDrag],
  template: `
    <rs-kanban-board>
      <rs-kanban-column columnId="PROSPECT" label="Prospecto" [count]="1" countLabel="1 oportunidad" (moved)="moves.push($event)">
        <div cdkDrag cdkDragData="op-1" class="card">OP-0001</div>
      </rs-kanban-column>
      <rs-kanban-column columnId="QUOTED" label="Cotizado" [count]="0" [disabled]="lockQuoted()" (moved)="moves.push($event)"></rs-kanban-column>
    </rs-kanban-board>
  `,
})
class HostComponent {
  readonly moves: KanbanMove[] = [];
  readonly lockQuoted = signal(false);
}

describe('KanbanColumnComponent', () => {
  let fixture: ComponentFixture<HostComponent>;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  it('shows the label and the count of each column', () => {
    const text = (css: string) => fixture.debugElement.queryAll(By.css(css)).map((item) => item.nativeElement.textContent.trim());
    expect(text('.label')).toEqual(['Prospecto', 'Cotizado']);
    expect(text('.count')).toEqual(['1', '0']);
    expect(fixture.debugElement.query(By.css('.count')).nativeElement.getAttribute('aria-label')).toBe('1 oportunidad');
  });

  it('is a group named after its label, and a drop list that holds the projected cards', () => {
    const column = fixture.debugElement.query(By.directive(KanbanColumnComponent));
    expect(column.nativeElement.getAttribute('role')).toBe('group');
    expect(column.nativeElement.getAttribute('aria-label')).toBe('Prospecto');
    expect(column.injector.get(CdkDropList)).toBeTruthy();
    expect(column.nativeElement.querySelector('.card').textContent).toBe('OP-0001');
  });

  it('emits the move when a card is dropped in another column, and nothing when it stays in its own', () => {
    const [from, to] = fixture.debugElement.queryAll(By.directive(CdkDropList)).map((item) => item.injector.get(CdkDropList));
    const card = fixture.debugElement.query(By.directive(CdkDrag)).injector.get(CdkDrag);
    const dropped = (previous: CdkDropList, current: CdkDropList) => ({ previousContainer: previous, container: current, item: card, currentIndex: 0, previousIndex: 0, isPointerOverContainer: true, distance: { x: 0, y: 0 }, dropPoint: { x: 0, y: 0 }, event: new MouseEvent('mouseup') });

    (to as CdkDropList).dropped.emit(dropped(from as CdkDropList, to as CdkDropList));
    (from as CdkDropList).dropped.emit(dropped(from as CdkDropList, from as CdkDropList));

    expect(fixture.componentInstance.moves).toEqual([{ id: 'op-1', from: 'PROSPECT', to: 'QUOTED', index: 0 }]);
  });

  it('a disabled column accepts no drop', () => {
    fixture.componentInstance.lockQuoted.set(true);
    fixture.detectChanges();
    const list = fixture.debugElement.queryAll(By.directive(CdkDropList))[1]?.injector.get(CdkDropList);
    expect(list?.disabled).toBe(true);
  });
});
