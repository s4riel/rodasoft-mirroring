import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The SVG bearing: the server-rendered hero image, the placeholder while the WebGL scene loads, and the fallback for
 * `prefers-reduced-motion` or devices without WebGL. The 3D version is `rs-bearing-3d`.
 */
@Component({
  selector: 'rs-bearing-hero',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 400 400" role="img" aria-label="Rodamiento de bolas">
      <defs>
        <radialGradient id="steel" cx="35%" cy="30%" r="80%">
          <stop offset="0%" style="stop-color: var(--gray-50)" />
          <stop offset="55%" style="stop-color: var(--gray-300)" />
          <stop offset="100%" style="stop-color: var(--gray-400)" />
        </radialGradient>
      </defs>
      <g transform="translate(200 200) rotate(-18) scale(1 0.86) translate(-200 -200)">
        <circle cx="200" cy="200" r="180" fill="url(#steel)" />
        <circle cx="200" cy="200" r="150" style="fill: var(--gray-700)" />
        <g class="balls">
          @for (a of angles; track a) {
            <circle [attr.cx]="200 + 122 * cos(a)" [attr.cy]="200 + 122 * sin(a)" r="24" fill="url(#steel)" />
          }
        </g>
        <circle cx="200" cy="200" r="95" fill="url(#steel)" />
        <circle cx="200" cy="200" r="62" style="fill: var(--gray-950)" />
      </g>
    </svg>
  `,
  styles: `
    :host { display: block; height: 100%; max-height: 520px; aspect-ratio: 1; margin-inline: auto; }
    svg { width: 100%; height: 100%; }
  `,
})
export class BearingHeroComponent {
  protected readonly angles = Array.from({ length: 9 }, (_, i) => (i * 2 * Math.PI) / 9);
  protected readonly cos = Math.cos;
  protected readonly sin = Math.sin;
}
