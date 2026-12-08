import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MoneyInputComponent } from './money-input.component';
import { formatAmount, fromCents, parseAmount, toCents } from './money-amount';

@Component({
  imports: [MoneyInputComponent, ReactiveFormsModule],
  template: `<rs-money-input [formControl]="control" ariaLabel="Importe" (balance)="balanced = balanced + 1" />`,
})
class Host {
  readonly control = new FormControl<string | null>(null);
  balanced = 0;
}

describe('money amounts', () => {
  it('reads the Bolivian and the plain notations', () => {
    expect(parseAmount('1.234,50')).toBe('1234.50');
    expect(parseAmount('1234,5')).toBe('1234.50');
    expect(parseAmount('1234.5')).toBe('1234.50');
    expect(parseAmount('1.234')).toBe('1234.00');
    expect(parseAmount('0007')).toBe('7.00');
    expect(parseAmount('')).toBe('');
  });
  it('refuses what is not an amount', () => {
    expect(parseAmount('12a')).toBeNull();
    expect(parseAmount('1,234')).toBeNull();
    expect(parseAmount('1234567890123')).toBeNull();
  });
  it('goes to cents and back without losing a cent', () => {
    expect(toCents('1234.50')).toBe(123450n);
    expect(fromCents(123450n)).toBe('1234.50');
    expect(fromCents(5n)).toBe('0.05');
    expect(fromCents(-250n)).toBe('-2.50');
    expect(fromCents(toCents('0.10') + toCents('0.20'))).toBe('0.30');
  });
  it('formats with the thousands dot and the decimal comma', () => {
    expect(formatAmount('1234567.80')).toBe('1.234.567,80');
    expect(formatAmount(null)).toBe('');
  });
});

describe('MoneyInputComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    return { fixture, host: fixture.componentInstance, input };
  }
  const type = (fixture: ReturnType<typeof setup>['fixture'], input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };

  it('shows the written value with the Bolivian format when it is not focused', () => {
    const { fixture, host, input } = setup();
    host.control.setValue('1234.5');
    fixture.detectChanges();
    expect(input.value).toBe('1.234,50');
  });

  it('writes decimal text to the control as it is typed, and null when empty', () => {
    const { fixture, host, input } = setup();
    input.dispatchEvent(new Event('focus'));
    type(fixture, input, '1.234,5');
    expect(host.control.value).toBe('1234.50');
    type(fixture, input, '');
    expect(host.control.value).toBeNull();
  });

  it('ignores letters', () => {
    const { fixture, host, input } = setup();
    input.dispatchEvent(new Event('focus'));
    type(fixture, input, '12');
    type(fixture, input, '12x');
    expect(host.control.value).toBe('12.00');
    expect(input.value).toBe('12');
  });

  it('asks for the balancing amount with "=" and does not type it', () => {
    const { fixture, host, input } = setup();
    const event = new KeyboardEvent('keydown', { key: '=', cancelable: true, bubbles: true });
    input.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(true);
    expect(host.balanced).toBe(1);
  });

  it('is disabled by the form', () => {
    const { fixture, host, input } = setup();
    host.control.disable();
    fixture.detectChanges();
    expect(input.disabled).toBe(true);
  });
});
