import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { checkMeasures, parseMeasureInput, searchMeasures, STORE_MEASURE_KEYS, type StoreDimensions, type StoreMeasureKey } from '@rodasoft/domain';
import { ButtonComponent } from '../button/button.component';
import { IconComponent } from '../icon/icon.component';

const NAMES: Record<StoreMeasureKey, string> = { d: 'Interior', D: 'Exterior', B: 'Ancho' };
const EMPTY: Record<StoreMeasureKey, string> = { d: '', D: '', B: '' };

let nextId = 0;

/**
 * "¿Es este tu rodamiento?": the buyer types what they measured and sees, per measure, whether it agrees with the product. When it
 * does not, a link leads to the products of the typed size. Measures alone never confirm seal, load or clearance, and it says so.
 */
@Component({
  selector: 'rs-measure-check',
  imports: [RouterLink, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './measure-check.component.html',
  styleUrl: './measure-check.component.scss',
})
export class MeasureCheckComponent {
  /** measures of the product; only the ones it has are asked for */
  readonly product = input.required<StoreDimensions>();
  readonly whatsappHref = input.required<string>();
  /** what the part is called in the question ("rodamiento", "repuesto") */
  readonly noun = input('rodamiento');

  protected readonly uid = `rs-measure-check-${nextId++}`;
  /** cleared when the product changes */
  protected readonly typed = linkedSignal({ source: this.product, computation: () => ({ ...EMPTY }) });

  private readonly values = computed(() => {
    const text = this.typed();
    return { d: parseMeasureInput(text.d), D: parseMeasureInput(text.D), B: parseMeasureInput(text.B) };
  });
  protected readonly check = computed(() => checkMeasures(this.product(), this.values()));
  protected readonly fields = computed(() =>
    STORE_MEASURE_KEYS.filter((key) => this.product()[key] !== null).map((key) => {
      const text = this.typed()[key];
      const invalid = text.trim() !== '' && this.values()[key] === null;
      return { key, name: NAMES[key], text, invalid, verdict: this.check().verdicts[key] ?? null };
    }),
  );
  protected readonly searchQuery = computed(() => searchMeasures(this.values()));

  protected type(key: StoreMeasureKey, value: string): void {
    this.typed.update((all) => ({ ...all, [key]: value }));
  }
}
