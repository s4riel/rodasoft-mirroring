import { booleanAttribute, ChangeDetectionStrategy, Component, ElementRef, forwardRef, input, output, signal, viewChild } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { formatAmount, parseAmount } from './money-amount';

let nextMoneyId = 0;

/**
 * Not in Figma yet (add to the Design System): the amount field of a voucher line. The value is decimal text with two decimals (`"1234.50"`, `null` when
 * empty), never a `number`, and it is read the Bolivian way: `1.234,50` and `1234,5` both mean 1 234.50. Blurred it shows `1.234,50`; focused it shows what
 * is being typed. Characters that cannot be part of an amount are refused as they are typed. Pressing `=` asks the host for the amount that balances
 * (the `balance` output) and does not type the sign.
 */
@Component({
  selector: 'rs-money-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MoneyInputComponent), multi: true }],
  templateUrl: './money-input.component.html',
  styleUrl: './money-input.component.scss',
})
export class MoneyInputComponent implements ControlValueAccessor {
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  readonly placeholder = input('');
  readonly ariaLabel = input('');
  readonly invalid = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  readonly inputId = input<string>(`rs-money-input-${nextMoneyId++}`);
  /** The `=` key was pressed: the host answers by writing the balancing amount. */
  readonly balance = output<void>();

  protected readonly value = signal<string | null>(null);
  /** What the person is typing while the field has the focus; `null` when it does not. */
  protected readonly typing = signal<string | null>(null);
  private readonly cvaDisabled = signal(false);

  private onChange: (value: string | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  protected shown(): string {
    return this.typing() ?? formatAmount(this.value());
  }

  protected isDisabled(): boolean {
    return this.disabled() || this.cvaDisabled();
  }

  /** Moves the focus to the field. */
  focus(): void {
    this.field()?.nativeElement.focus();
  }

  writeValue(value: string | null): void {
    this.value.set(value ? (parseAmount(value) || null) : null);
    this.typing.set(null);
  }
  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(isDisabled: boolean): void {
    this.cvaDisabled.set(isDisabled);
  }

  protected onFocus(): void {
    const current = this.value();
    // typing starts from the plain amount, with the decimal comma and no thousands dots
    this.typing.set(current ? formatAmount(current).replace(/\./g, '') : '');
    queueMicrotask(() => this.field()?.nativeElement.select());
  }

  protected onInput(text: string): void {
    const field = this.field()?.nativeElement;
    const parsed = parseAmount(text);
    if (!/^[\d.,\s]*$/.test(text) || (parsed === null && !/^[\d.\s]*,?\d{0,2}$/.test(text))) {
      // not on its way to an amount: put back what was there
      if (field) field.value = this.typing() ?? '';
      return;
    }
    this.typing.set(text);
    const next = parsed ? parsed : null;
    if (next !== this.value()) {
      this.value.set(next);
      this.onChange(next);
    }
  }

  protected onBlur(): void {
    this.typing.set(null);
    this.onTouched();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === '=') {
      event.preventDefault();
      this.balance.emit();
    }
  }
}
