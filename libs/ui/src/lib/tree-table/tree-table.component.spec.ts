import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DocTableColumn } from '../doc-table/doc-table.component';
import { TreeTableCellDirective } from './tree-table-cell.directive';
import { TreeTableComponent, TreeTableRow, treeParentIds } from './tree-table.component';

const COLUMNS: DocTableColumn[] = [
  { key: 'code', label: 'Código', type: 'code' },
  { key: 'name', label: 'Nombre' },
  { key: 'state', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom' },
];

const ROWS: TreeTableRow[] = [
  { id: '1', parentId: null, label: 'ACTIVO', cells: { code: '1', name: 'ACTIVO', state: { label: 'Activo', status: 'success' } } },
  { id: '11', parentId: '1', label: 'Corriente', cells: { code: '1.1', name: 'Activo corriente' } },
  { id: '111', parentId: '11', cells: { code: '1.1.1', name: 'Disponible' } },
  { id: '2', parentId: null, dimmed: true, cells: { code: '2', name: 'PASIVO' } },
];

@Component({
  imports: [TreeTableComponent, TreeTableCellDirective],
  template: `
    <rs-tree-table tableLabel="Plan de cuentas" emptyLabel="Sin cuentas" expandLabel="Expandir" collapseLabel="Contraer" [columns]="columns" [rows]="rows()" [(expanded)]="expanded" (rowActivated)="activated.push($event)">
      <ng-template rsTreeCell="actions" let-row><button class="act">{{ row.id }}</button></ng-template>
    </rs-tree-table>
  `,
})
class Host {
  readonly columns = COLUMNS;
  readonly rows = signal<TreeTableRow[]>(ROWS);
  readonly expanded = signal<readonly string[]>([]);
  readonly activated: string[] = [];
}

describe('TreeTableComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const codes = () => Array.from(el.querySelectorAll('tbody tr td:first-child .content')).map((cell) => cell.textContent?.trim());
    return { fixture, el, host: fixture.componentInstance, codes };
  }

  it('shows the roots and hides what is under a closed parent', () => {
    const { codes, el } = setup();
    expect(codes()).toEqual(['1', '2']);
    expect(el.querySelector('table')?.getAttribute('role')).toBe('treegrid');
    expect(el.querySelectorAll('button.toggle')).toHaveLength(1);
  });

  it('opens a parent with its toggle and indents its children', () => {
    const { fixture, el, host, codes } = setup();
    (el.querySelector('button.toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host.expanded()).toEqual(['1']);
    expect(codes()).toEqual(['1', '1.1', '2']);
    const rows = Array.from(el.querySelectorAll('tbody tr'));
    expect(rows.map((row) => row.getAttribute('aria-level'))).toEqual(['1', '2', '1']);
    expect(rows[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(rows[1]?.getAttribute('aria-expanded')).toBe('false');
  });

  it('closing a parent hides the whole branch, even when its children stay marked open', () => {
    const { fixture, host, codes } = setup();
    host.expanded.set(['1', '11']);
    fixture.detectChanges();
    expect(codes()).toEqual(['1', '1.1', '1.1.1', '2']);
    host.expanded.set(['11']);
    fixture.detectChanges();
    expect(codes()).toEqual(['1', '2']);
  });

  it('opens with ArrowRight and closes with ArrowLeft on the toggle', () => {
    const { fixture, el, host } = setup();
    const toggle = el.querySelector('button.toggle') as HTMLButtonElement;
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(host.expanded()).toEqual(['1']);
    (el.querySelector('button.toggle') as HTMLButtonElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(host.expanded()).toEqual([]);
  });

  it('names the toggle with the row label and renders status and custom cells', () => {
    const { fixture, el, host } = setup();
    expect(el.querySelector('button.toggle')?.getAttribute('aria-label')).toBe('Expandir ACTIVO');
    expect(el.querySelector('rs-status-pill')?.textContent).toContain('Activo');
    expect(el.querySelector('button.act')?.textContent).toBe('1');
    host.expanded.set(['1']);
    fixture.detectChanges();
    expect(el.querySelector('button.toggle')?.getAttribute('aria-label')).toBe('Contraer ACTIVO');
  });

  it('dims a row and shows the empty message', () => {
    const { fixture, el, host } = setup();
    expect(el.querySelectorAll('tbody tr')[1]?.classList.contains('dimmed')).toBe(true);
    host.rows.set([]);
    fixture.detectChanges();
    expect(el.querySelector('td.empty')?.textContent).toBe('Sin cuentas');
  });

  it('treats a row whose parent is missing as a root and survives a cycle', () => {
    const { fixture, host, codes } = setup();
    host.rows.set([
      { id: 'a', parentId: 'ghost', cells: { code: 'a' } },
      { id: 'b', parentId: 'c', cells: { code: 'b' } },
      { id: 'c', parentId: 'b', cells: { code: 'c' } },
    ]);
    host.expanded.set(['b', 'c']);
    fixture.detectChanges();
    expect(codes()).toEqual(['a']);
  });

  it('lists the ids of the parent rows', () => {
    expect(treeParentIds(ROWS)).toEqual(['1', '11']);
  });

  describe('row keyboard', () => {
    const key = (el: HTMLElement, name: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    const rowEls = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('tbody tr'));
    const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute('data-id');

    it('gives the tab stop to one row and sets level, size and position', () => {
      const { fixture, el, host } = setup();
      host.expanded.set(['1']);
      fixture.detectChanges();
      const rows = rowEls(el);
      expect(rows.map((row) => row.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
      expect(rows.map((row) => row.getAttribute('aria-setsize'))).toEqual(['2', '1', '2']);
      expect(rows.map((row) => row.getAttribute('aria-posinset'))).toEqual(['1', '1', '2']);
    });

    it('moves between rows with ArrowDown, ArrowUp, Home and End, and the tab stop follows', () => {
      const { fixture, el, host } = setup();
      document.body.append(el);
      host.expanded.set(['1']);
      fixture.detectChanges();
      rowEls(el)[0].focus();
      key(rowEls(el)[0], 'ArrowDown');
      expect(focused()).toBe('11');
      fixture.detectChanges();
      expect(rowEls(el).map((row) => row.getAttribute('tabindex'))).toEqual(['-1', '0', '-1']);
      key(rowEls(el)[1], 'End');
      expect(focused()).toBe('2');
      key(rowEls(el)[2], 'ArrowUp');
      expect(focused()).toBe('11');
      key(rowEls(el)[1], 'Home');
      expect(focused()).toBe('1');
      el.remove();
    });

    it('opens a parent with ArrowRight, then goes to its first child; ArrowLeft goes to the parent, then closes it', () => {
      const { fixture, el, host } = setup();
      document.body.append(el);
      rowEls(el)[0].focus();
      key(rowEls(el)[0], 'ArrowRight');
      fixture.detectChanges();
      expect(host.expanded()).toEqual(['1']);
      key(rowEls(el)[0], 'ArrowRight');
      expect(focused()).toBe('11');
      key(rowEls(el)[1], 'ArrowLeft');
      expect(focused()).toBe('1');
      key(rowEls(el)[0], 'ArrowLeft');
      fixture.detectChanges();
      expect(host.expanded()).toEqual([]);
      el.remove();
    });

    it('emits the row on Enter and leaves keys pressed on an inner control alone', () => {
      const { fixture, el, host } = setup();
      key(rowEls(el)[0], 'Enter');
      expect(host.activated).toEqual(['1']);
      key(el.querySelector('tbody tr button.act') as HTMLElement, 'Enter');
      expect(host.activated).toEqual(['1']);
      fixture.detectChanges();
    });
  });
});
