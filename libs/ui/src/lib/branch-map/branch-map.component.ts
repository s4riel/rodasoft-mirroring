import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { BOLIVIA_OUTLINE, projectPlace, relativePositions, type MapPlace } from './branch-map.geometry';

export type { MapPlace } from './branch-map.geometry';

/**
 * Self-made map of the branches (HU-WEB-14), with no map service: the silhouette of Bolivia with the city, and a sketch of where the
 * branches sit relative to each other. Markers are buttons that select a branch (two-way `selected`). The sketch only places branches
 * that have coordinates; without them it says so instead of inventing a position. It is a drawing for orientation, not to scale.
 */
@Component({
  selector: 'rs-branch-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './branch-map.component.html',
  styleUrl: './branch-map.component.scss',
})
export class BranchMapComponent {
  readonly places = input.required<readonly MapPlace[]>();
  /** Id of the highlighted place. */
  readonly selected = model<string | null>(null);
  readonly city = input('Cochabamba');
  readonly cityLatitude = input(-17.3895);
  readonly cityLongitude = input(-66.1568);

  protected readonly outline = BOLIVIA_OUTLINE;
  protected readonly cityPoint = computed(() => projectPlace(this.cityLatitude(), this.cityLongitude()));
  protected readonly markers = computed(() => relativePositions(this.places()));
  protected readonly summary = computed(() => {
    const count = this.places().length;
    return `${this.city()}: ${count} ${count === 1 ? 'sucursal' : 'sucursales'}`;
  });
}
