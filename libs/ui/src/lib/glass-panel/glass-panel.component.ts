import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';

export type GlassPanelElevation = 1 | 2 | 3;
export type GlassPanelPadding = 'none' | 'sm' | 'md' | 'lg';

/**
 * Liquid-glass surface of the online store: a translucent, blurred panel with a specular highlight and a 3D elevation.
 * Everything visual comes from the `--glass-*` and `--elevation-3d-*` tokens, so it follows the theme. Without `backdrop-filter`
 * (or with "reduce transparency") it becomes an opaque `--glass-fallback-bg` surface. `interactive` adds a lift and an accent glow
 * on hover/focus, CSS only. The content is projected.
 */
@Component({
  selector: 'rs-glass-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-elevation]': 'elevation()',
    '[attr.data-padding]': 'padding()',
    '[attr.data-interactive]': 'interactive() ? "" : null',
  },
  templateUrl: './glass-panel.component.html',
  styleUrl: './glass-panel.component.scss',
})
export class GlassPanelComponent {
  readonly elevation = input<GlassPanelElevation>(2);
  readonly padding = input<GlassPanelPadding>('md');
  /** Lifts and glows on hover / keyboard focus inside. The panel itself is not focusable: project a link or button for the action. */
  readonly interactive = input(false, { transform: booleanAttribute });
}
