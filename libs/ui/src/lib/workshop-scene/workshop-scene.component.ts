import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type WorkshopSceneVariant = 'shelves' | 'bench';

/**
 * Decorative workshop background of the store: a photo, darkened so text stays readable, filling its positioned parent (put it
 * first). The photos come from CSS custom properties the app defines (`--scene-photo-shelves`, `--scene-photo-bench`), so a new
 * picture is one line there. Without them only the gradients show.
 */
@Component({
  selector: 'rs-workshop-scene',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.data-variant]': 'variant()' },
  templateUrl: './workshop-scene.component.html',
  styleUrl: './workshop-scene.component.scss',
})
export class WorkshopSceneComponent {
  readonly variant = input<WorkshopSceneVariant>('shelves');
}
