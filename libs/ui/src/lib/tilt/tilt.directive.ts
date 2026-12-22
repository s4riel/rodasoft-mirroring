import { DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/**
 * Pointer-follow 3D tilt, CSS only on the styling side: it writes `--tilt-x`, `--tilt-y` (angles) and `--glow-x`, `--glow-y`
 * (percentages) on the host and the component's stylesheet decides what to do with them. No state inputs. It does nothing
 * for touch pointers or with `prefers-reduced-motion`.
 *
 * Cheap on purpose: the bounding box is measured once per hover (not per move), moves are coalesced into one style write per
 * animation frame, and nothing is read back from layout while the pointer moves.
 */
@Directive({
  selector: '[rsTilt]',
  host: {
    '(pointerenter)': 'onEnter($event)',
    '(pointermove)': 'onMove($event)',
    '(pointerleave)': 'reset()',
    '(pointercancel)': 'reset()',
  },
})
export class TiltDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private max = 0;
  private rect: DOMRect | null = null;
  private frame = 0;
  private px = 0.5;
  private py = 0.5;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelFrame());
  }

  /** Maximum angle in degrees, read once from the `--tilt-max` token. */
  private maxAngle(): number {
    if (!this.max) this.max = parseFloat(getComputedStyle(this.el).getPropertyValue('--tilt-max')) || 9;
    return this.max;
  }

  private enabled(e: PointerEvent): boolean {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return false;
    return !(typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  protected onEnter(e: PointerEvent): void {
    if (!this.enabled(e)) return;
    this.rect = this.el.getBoundingClientRect();
    this.maxAngle();
  }

  protected onMove(e: PointerEvent): void {
    if (!this.enabled(e)) return;
    // measured against the untilted box on enter; a card that moved since (scroll) re-measures on its next hover
    const r = (this.rect ??= this.el.getBoundingClientRect());
    if (!r.width || !r.height) return;
    this.px = (e.clientX - r.left) / r.width;
    this.py = (e.clientY - r.top) / r.height;
    if (!this.frame) this.frame = requestAnimationFrame(() => this.write());
  }

  protected reset(): void {
    this.cancelFrame();
    this.rect = null;
    const s = this.el.style;
    s.removeProperty('--tilt-x');
    s.removeProperty('--tilt-y');
    s.removeProperty('--glow-x');
    s.removeProperty('--glow-y');
  }

  private write(): void {
    this.frame = 0;
    const m = this.maxAngle();
    const s = this.el.style;
    s.setProperty('--tilt-y', `${((this.px - 0.5) * 2 * m).toFixed(2)}deg`);
    s.setProperty('--tilt-x', `${((0.5 - this.py) * 2 * m).toFixed(2)}deg`);
    s.setProperty('--glow-x', `${(this.px * 100).toFixed(1)}%`);
    s.setProperty('--glow-y', `${(this.py * 100).toFixed(1)}%`);
  }

  private cancelFrame(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}
