import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type SearchCommandGroup, type SearchCommandOption, SearchCommandComponent } from './search-command.component';

const GROUPS: SearchCommandGroup[] = [
  { label: 'Productos', options: [{ id: 'p:a', title: '6205-2RS', meta: 'Bs 85,00', stock: { level: 'in_stock', label: 'En stock' }, photo: null, icon: 'bearing' }] },
  { label: 'Marcas', options: [{ id: 'b:skf', title: 'SKF' }] },
];

@Component({
  imports: [SearchCommandComponent],
  template: `<rs-search-command listLabel="Sugerencias" [groups]="groups()" [message]="message()" [(value)]="text" (picked)="picked.push($event)" (submitted)="sent.push($event)" />
    <button type="button">fuera</button>`,
})
class HostComponent {
  readonly text = signal('');
  readonly groups = signal<SearchCommandGroup[]>([]);
  readonly message = signal('');
  readonly picked: SearchCommandOption[] = [];
  readonly sent: string[] = [];
}

describe('SearchCommandComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;
  let input: HTMLInputElement;

  async function type(value: string) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    host.groups.set(GROUPS);
    await fixture.whenStable();
  }
  async function press(key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    await fixture.whenStable();
    return event;
  }
  const options = () => Array.from(el.querySelectorAll<HTMLElement>('[role="option"]'));
  const selected = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true');
  const expanded = () => input.getAttribute('aria-expanded');

  beforeEach(async () => {
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    await fixture.whenStable();
    input = el.querySelector('input') as HTMLInputElement;
  });

  it('draws the icon when a photo does not load', async () => {
    await type('6205');
    host.groups.set([{ label: 'Productos', options: [{ id: 'p:a', title: '6205-2RS', photo: '/gone.jpg', icon: 'bearing' }] }]);
    await fixture.whenStable();
    const row = () => options()[0];
    row().querySelector('img')?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(row().querySelector('img')).toBeNull();
    expect(row().querySelector('rs-icon')).not.toBeNull();
  });

  it('is a combobox that controls a listbox, closed while there is nothing to show', () => {
    expect(input.getAttribute('role')).toBe('combobox');
    expect(expanded()).toBe('false');
    const list = el.querySelector('[role="listbox"]') as HTMLElement;
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    expect(list.getAttribute('aria-label')).toBe('Sugerencias');
  });

  it('moves through the options with the arrows, the field being one stop of the cycle', async () => {
    await type('62');
    expect(expanded()).toBe('true');
    expect(selected()).toBe(-1);
    await press('ArrowDown');
    expect(selected()).toBe(0);
    expect(input.getAttribute('aria-activedescendant')).toBe(options()[0].id);
    await press('ArrowDown');
    await press('ArrowDown');
    expect(selected()).toBe(-1);
    expect(input.getAttribute('aria-activedescendant')).toBeNull();
    await press('ArrowUp');
    expect(selected()).toBe(1);
  });

  it('picks the highlighted option with Enter', async () => {
    await type('62');
    await press('ArrowDown');
    const enter = await press('Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(host.picked.map((o) => o.id)).toEqual(['p:a']);
    expect(expanded()).toBe('false');
  });

  it('leaves Enter to the form when no option is highlighted', async () => {
    await type('6205');
    expect((await press('Enter')).defaultPrevented).toBe(false);
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(host.sent).toEqual(['6205']);
  });

  it('closes with Escape, then clears, and reopens with the arrows', async () => {
    await type('62');
    await press('Escape');
    expect(expanded()).toBe('false');
    expect(host.text()).toBe('62');
    await press('ArrowDown');
    expect(expanded()).toBe('true');
    await press('Escape');
    await press('Escape');
    expect(host.text()).toBe('');
  });

  it('picks with a click without letting the press take the focus, and closes when the focus leaves', async () => {
    await type('62');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    options()[1].dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    options()[1].click();
    expect(host.picked.map((o) => o.id)).toEqual(['b:skf']);
    await type('62x');
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: el.querySelector('button[type="button"]') }));
    await fixture.whenStable();
    expect(expanded()).toBe('false');
  });

  it('announces the message of the host', async () => {
    host.message.set('Sin coincidencias');
    await type('zz');
    host.groups.set([]);
    await fixture.whenStable();
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Sin coincidencias');
    expect(expanded()).toBe('false');
  });
});
