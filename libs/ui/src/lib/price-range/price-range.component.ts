import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  forwardRef,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

export type PriceRangeValue = readonly [number, number];

/**
 * Figma: PriceRange State=Default|Hover|Pressed|Focus|Disabled.
 * Dual slider + two numeric fields. ControlValueAccessor over `[min, max]`; also usable with `[(value)]`.
 * `value` follows the thumb while it is dragged; `committed` fires once, when it is released or a field is confirmed: use it for
 * work that must not run on every step (a search, a navigation).
 * Without a value the full range `[min, max]` is selected.
 */
@Component({
  selector: 'rs-price-range',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => PriceRangeComponent), multi: true },
  ],
  templateUrl: './price-range.component.html',
  styleUrl: './price-range.component.scss',
  host: { '[class.is-disabled]': 'isDisabled()' },
})
export class PriceRangeComponent implements ControlValueAccessor {
  /** Selected `[from, to]`; `null` means the whole range. */
  readonly value = model<PriceRangeValue | null>(null);
  /** The range the user settled on. */
  readonly committed = output<PriceRangeValue>();
  readonly min = input(0);
  readonly max = input(1000);
  readonly step = input(1);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Visible / accessible texts (Spanish copy comes from the app). */
  readonly label = input('');
  readonly lowLabel = input('');
  readonly highLabel = input('');
  /** Currency prefix inside the numeric fields, e.g. "Bs". */
  readonly prefix = input('');

  private readonly formDisabled = signal(false);
  protected readonly isDisabled = computed(() => this.disabled() || this.formDisabled());
  protected readonly low = computed(() => this.value()?.[0] ?? this.min());
  protected readonly high = computed(() => this.value()?.[1] ?? this.max());
  protected readonly fromPct = computed(() => this.pct(this.low()));
  protected readonly toPct = computed(() => this.pct(this.high()));

  /** With both thumbs in the upper half the low one goes on top; at the maximum it would be stuck under the high one. */
  protected readonly lowOnTop = computed(() => this.fromPct() > 50);

  private onChange: (value: PriceRangeValue) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  private pct(n: number): number {
    const span = this.max() - this.min();
    return span <= 0 ? 0 : Math.min(100, Math.max(0, ((n - this.min()) / span) * 100));
  }

  private clamp(n: number): number {
    return Math.min(this.max(), Math.max(this.min(), n));
  }

  /**
   * An emptied field goes back to its end of the range. The input is rewritten because a clamped value may equal the bound one, which
   * Angular would not refresh.
   */
  protected setLow(field: HTMLInputElement): void {
    const n = field.valueAsNumber;
    this.update([Math.min(Number.isFinite(n) ? this.clamp(n) : this.min(), this.high()), this.high()]);
    field.value = String(this.low());
  }

  protected setHigh(field: HTMLInputElement): void {
    const n = field.valueAsNumber;
    this.update([this.low(), Math.max(Number.isFinite(n) ? this.clamp(n) : this.max(), this.low())]);
    field.value = String(this.high());
  }

  protected commit(): void {
    this.committed.emit([this.low(), this.high()]);
  }

  private update(next: PriceRangeValue): void {
    this.value.set(next);
    this.onChange(next);
  }

  writeValue(value: PriceRangeValue | null): void {
    this.value.set(value);
  }
  registerOnChange(fn: (value: PriceRangeValue) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(isDisabled: boolean): void {
    this.formDisabled.set(isDisabled);
  }
}
