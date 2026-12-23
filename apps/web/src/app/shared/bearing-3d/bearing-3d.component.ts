import { afterNextRender, booleanAttribute, ChangeDetectionStrategy, Component, DestroyRef, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { BearingHeroComponent } from './bearing-hero.component';
import type { BearingScene } from './bearing-scene';

/**
 * The hero bearing in WebGL (Three.js): drawn procedurally, or loaded from `/models/bearing.glb` when that file exists. It loads three.js lazily, in the browser only (the Home puts
 * it behind `@defer (on viewport)`). Until the first frame is on screen, and whenever WebGL is missing or `prefers-reduced-motion`
 * is set, the SVG bearing stays visible instead. Pointer parallax and the "explode" (by scroll, or set by the host with `explode`)
 * drive the scene, which renders on demand and sleeps when nothing moves. Leaving the page disposes of the WebGL context.
 */
@Component({
  selector: 'rs-bearing-3d',
  imports: [BearingHeroComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-live]': 'live()' },
  template: `
    <rs-bearing-hero class="fallback" />
    <canvas #canvas class="canvas" aria-hidden="true"></canvas>
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; }
    .fallback { position: absolute; top: 0; left: 50%; height: 100%; translate: -50% 0; transition: opacity var(--motion-slow) var(--ease-out); }
    .canvas { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; transition: opacity var(--motion-slow) var(--ease-out); }
    :host(.is-live) .canvas { opacity: 1; }
    :host(.is-live) .fallback { opacity: 0; }
    @media (prefers-reduced-motion: reduce) { .fallback, .canvas { transition: none; } }
  `,
})
export class Bearing3dComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  protected readonly live = signal(false);
  /** 0 assembled, 1 apart; null (the Home) takes it from the page scroll. */
  readonly explode = input<number | null>(null);
  private readonly scene = signal<BearingScene | null>(null);
  /** false lights the model with the built-in room instead of downloading `env.hdr`. */
  readonly environmentMap = input(true, { transform: booleanAttribute });
  /** Keep the SVG until the final model is ready, so there is one crossfade and no swap afterwards. */
  readonly settle = input(false, { transform: booleanAttribute });

  constructor() {
    effect(() => {
      const explode = this.explode();
      if (explode !== null) this.scene()?.setExplode(explode);
    });
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      // reduced motion: still draw the 3D bearing, but as one still frame (no spin, parallax or scroll explode)
      const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      const teardown: (() => void)[] = [];
      let destroyed = false;
      destroyRef.onDestroy(() => {
        destroyed = true;
        teardown.forEach((fn) => fn());
      });
      void this.init(teardown, () => destroyed, still);
    });
  }

  private async init(teardown: (() => void)[], isDestroyed: () => boolean, still: boolean): Promise<void> {
    try {
      // three.js is only fetched here (this component is behind `@defer (on viewport)`)
      const { BearingScene } = await import('./bearing-scene');
      if (isDestroyed()) return;

      const scene: BearingScene = new BearingScene(this.canvas().nativeElement, { animate: !still });
      teardown.push(() => scene.dispose());
      this.scene.set(scene);

      // the stage's document position is measured on resize only, so scrolling never reads layout
      let stageTop = 0;
      let stageHeight = 0;
      const measure = () => {
        stageTop = this.host.getBoundingClientRect().top + scrollY;
        stageHeight = this.host.offsetHeight;
        scene.resize(this.host.clientWidth, this.host.clientHeight);
      };
      const observer = new ResizeObserver(measure);
      observer.observe(this.host);
      teardown.push(() => observer.disconnect());
      measure();

      // draw only while the stage is on screen and the tab is visible
      let visible = true;
      const sync = () => (visible && !document.hidden ? scene.resume() : scene.pause());
      const io = new IntersectionObserver((entries) => {
        visible = entries.some((e) => e.isIntersecting);
        sync();
      });
      io.observe(this.host);
      document.addEventListener('visibilitychange', sync);
      teardown.push(() => {
        io.disconnect();
        document.removeEventListener('visibilitychange', sync);
      });

      if (!still) {
        // mouse and pen only (no parallax on touch); the handler just stores values, the scene applies them in its own frame
        const onPointer = (e: PointerEvent) => {
          if (e.pointerType === 'touch') return;
          scene.setPointer((e.clientX / innerWidth) * 2 - 1, -((e.clientY / innerHeight) * 2 - 1));
        };
        window.addEventListener('pointermove', onPointer, { passive: true });

        // explode on scroll: 0 once the stage top reaches 30% of the viewport, 1 when it has scrolled out. The scene eases it.
        const onScroll = () => {
          const start = stageTop - innerHeight * 0.3;
          const end = stageTop + stageHeight;
          scene.setExplode((scrollY - start) / (end - start));
        };
        teardown.push(() => window.removeEventListener('pointermove', onPointer));
        if (this.explode() === null) {
          window.addEventListener('scroll', onScroll, { passive: true });
          teardown.push(() => window.removeEventListener('scroll', onScroll));
          onScroll();
        }
      }

      sync();
      const environment = this.environmentMap();
      if (this.settle()) {
        await scene.loadAssets({ environment });
        if (isDestroyed()) return;
      }
      this.live.set(true);

      // optional real model (/models/bearing.glb): swapped in when it exists; the procedural bearing stays otherwise
      if (!this.settle()) void scene.loadAssets({ environment });
    } catch {
      // no WebGL or a chunk failed to load: the SVG fallback stays
    }
  }
}
