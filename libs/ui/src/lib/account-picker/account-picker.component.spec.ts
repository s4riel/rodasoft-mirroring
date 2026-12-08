import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { AccountPickerComponent, AccountPickerOption } from './account-picker.component';

const ACCOUNTS: AccountPickerOption[] = [
  { id: 'a', code: '1.1.1.01', name: 'Caja' },
  { id: 'b', code: '1.1.1.02', name: 'Caja chica' },
  { id: 'c', code: '1.1.1', name: 'Disponible', postable: false },
  { id: 'd', code: '5.2.2.06', name: 'Gastos varios', inactive: true },
  { id: 'e', code: '4.1.1.01', name: 'Ventas de mercaderías' },
];

@Component({
  imports: [AccountPickerComponent, ReactiveFormsModule],
  template: `<rs-account-picker [formControl]="control" [accounts]="accounts" [postableOnly]="only" placeholder="Elige una cuenta" searchPlaceholder="Buscar" emptyLabel="Sin resultados" clearLabel="Quitar" />`,
})
class Host {
  accounts = ACCOUNTS;
  only = true;
  readonly control = new FormControl<string | null>(null);
}

const input = (el: HTMLElement) => el.querySelector('input[role=combobox]') as HTMLInputElement;
const key = (el: HTMLElement, name: string) => input(el).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));

describe('AccountPickerComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const open = async () => {
      input(el).click();
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const options = () => Array.from(el.querySelectorAll('li.option')).map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    const type = (text: string) => {
      const field = input(el);
      field.value = text;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { fixture, el, host: fixture.componentInstance, open, options, type };
  }

  it('shows the placeholder, then the code and the name of the chosen account', () => {
    const { fixture, el, host } = setup();
    expect(input(el).getAttribute('placeholder')).toBe('Elige una cuenta');
    host.control.setValue('a');
    fixture.detectChanges();
    expect(input(el).value).toBe('1.1.1.01 · Caja');
  });

  it('offers only active accounts that accept entries by default', async () => {
    const { open, options } = setup();
    await open();
    expect(options()).toEqual(['1.1.1.01 Caja', '1.1.1.02 Caja chica', '4.1.1.01 Ventas de mercaderías']);
  });

  it('offers every account when postableOnly is off', async () => {
    const { fixture, host, open, options } = setup();
    host.only = false;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    await open();
    expect(options()).toHaveLength(5);
  });

  it('filters by the start of the code or by part of the name, ignoring accents and case', async () => {
    const { el, open, options, type } = setup();
    await open();
    type('1.1.1.02');
    expect(options()).toEqual(['1.1.1.02 Caja chica']);
    type('MERCADERIAS');
    expect(options()).toEqual(['4.1.1.01 Ventas de mercaderías']);
    type('xyz');
    expect(options()).toEqual([]);
    expect(el.querySelector('.menu')?.textContent).toContain('Sin resultados');
    expect(input(el).getAttribute('aria-activedescendant')).toBeNull();
  });

  it('chooses with the mouse and writes the id to the form', async () => {
    const { fixture, el, host, open } = setup();
    await open();
    (el.querySelectorAll('li.option')[1] as HTMLElement).click();
    fixture.detectChanges();
    expect(host.control.value).toBe('b');
    expect(el.querySelector('.menu')).toBeNull();
  });

  it('chooses with the keyboard: ArrowDown moves and Enter picks', async () => {
    const { fixture, el, host, open } = setup();
    await open();
    key(el, 'ArrowDown');
    fixture.detectChanges();
    key(el, 'Enter');
    fixture.detectChanges();
    expect(host.control.value).toBe('b');
  });

  it('Escape closes without choosing, and the clear button empties the value', async () => {
    const { fixture, el, host, open } = setup();
    await open();
    key(el, 'Escape');
    fixture.detectChanges();
    expect(el.querySelector('.menu')).toBeNull();
    expect(host.control.value).toBeNull();
    host.control.setValue('a');
    fixture.detectChanges();
    (el.querySelector('.clear') as HTMLElement).click();
    fixture.detectChanges();
    expect(host.control.value).toBeNull();
  });

  it('does not open when disabled', () => {
    const { fixture, el, host } = setup();
    host.control.disable();
    fixture.detectChanges();
    input(el).click();
    fixture.detectChanges();
    expect(input(el).disabled).toBe(true);
    expect(el.querySelector('.menu')).toBeNull();
  });

  it('is a combobox on the text input: expanded state, controlled listbox and the active option', async () => {
    const { fixture, el, open } = setup();
    expect(input(el).getAttribute('aria-expanded')).toBe('false');
    await open();
    const field = input(el);
    expect(field.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('ul')?.getAttribute('role')).toBe('listbox');
    expect(field.getAttribute('aria-controls')).toBe(el.querySelector('ul')?.id);
    expect(field.getAttribute('aria-activedescendant')).toBe(el.querySelectorAll('li.option')[0]?.id);
    key(el, 'End');
    fixture.detectChanges();
    expect(field.getAttribute('aria-activedescendant')).toBe(el.querySelectorAll('li.option')[2]?.id);
    key(el, 'Home');
    fixture.detectChanges();
    expect(field.getAttribute('aria-activedescendant')).toBe(el.querySelectorAll('li.option')[0]?.id);
  });

  it('opens with ArrowDown from the closed input and keeps the focus in it after choosing', () => {
    const { fixture, el, host } = setup();
    document.body.append(el);
    input(el).focus();
    key(el, 'ArrowDown');
    fixture.detectChanges();
    expect(el.querySelector('.menu')).not.toBeNull();
    key(el, 'Enter');
    fixture.detectChanges();
    expect(host.control.value).toBe('a');
    expect(document.activeElement).toBe(input(el));
    el.remove();
  });
});
