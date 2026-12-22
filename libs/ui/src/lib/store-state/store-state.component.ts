import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** `missing`: nothing matches (one ball is gone). `broken`: something failed (the ring is open). `assembly`: not ready yet (balls still to fit). */
export type StoreStateScene = 'missing' | 'broken' | 'assembly';

const BALLS = 9;
const PITCH_RADIUS = 87;
/** Slots without a ball, by scene. */
const EMPTY_SLOTS: Record<StoreStateScene, readonly number[]> = { missing: [1], broken: [], assembly: [1, 2, 3, 4] };

/** Every ball slot of the bearing, clockwise from the top. */
const SLOTS = Array.from({ length: BALLS }, (_, index) => {
  const angle = (index * 2 * Math.PI) / BALLS - Math.PI / 2;
  return { index, x: +(160 + PITCH_RADIUS * Math.cos(angle)).toFixed(2), y: +(160 + PITCH_RADIUS * Math.sin(angle)).toFixed(2) };
});

/**
 * Empty, error and "not ready" state of the online store: a steel bearing engraved with the company name, whose red part tells
 * what is wrong. The default slot holds the actions. The ERP uses `rs-empty-state`.
 */
@Component({
  selector: 'rs-store-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-scene]': 'scene()' },
  templateUrl: './store-state.component.html',
  styleUrl: './store-state.component.scss',
})
export class StoreStateComponent {
  readonly scene = input<StoreStateScene>('missing');
  readonly eyebrow = input<string>('');
  readonly heading = input.required<string>();
  readonly description = input<string>('');

  protected readonly slots = computed(() => SLOTS.map((slot) => ({ ...slot, empty: EMPTY_SLOTS[this.scene()].includes(slot.index) })));
}
