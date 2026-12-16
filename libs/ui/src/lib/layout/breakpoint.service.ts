import { isPlatformBrowser } from '@angular/common';
import { computed, DestroyRef, inject, Injectable, PLATFORM_ID, Signal, signal } from '@angular/core';
import { Breakpoint, BREAKPOINTS, breakpointQuery } from './breakpoints';

/**
 * Reactive viewport size with the same scale as the SCSS mixins.
 * Prefer CSS (`up()`/`down()`) and use this only when behavior, not style, depends on the width (sidebar mode, drawer vs. inline panel).
 * SSR-safe: on the server there is no `matchMedia`, so it reports a desktop viewport (the markup is rendered for desktop and hydrates in the browser).
 */
@Injectable({ providedIn: 'root' })
export class BreakpointService {
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly signals = new Map<Breakpoint, ReturnType<typeof signal<boolean>>>();
  private readonly destroyRef = inject(DestroyRef);

  /** Below `md` (phones). */
  readonly isMobile = computed(() => !this.up('md')());
  /** From `md` up to (excluding) `lg` (portrait tablets). */
  readonly isTablet = computed(() => this.up('md')() && !this.up('lg')());
  /** From `lg` up (landscape tablets, laptops, desktops). */
  readonly isDesktop = computed(() => this.up('lg')());

  /**
   * True while the main pointer is imprecise (a finger: tablets and phones). Behavior that fights scrolling on touch, such as
   * dragging a list row, is turned off with it. A laptop with a touch screen and a mouse reports a fine pointer.
   */
  readonly isCoarsePointer: Signal<boolean> = this.watch('(pointer: coarse)');

  /** Signal that is true while the viewport is at least as wide as the breakpoint. */
  up(bp: Breakpoint): Signal<boolean> {
    let state = this.signals.get(bp);
    if (!state) {
      state = signal(this.browser ? this.matches(bp) : true);
      this.signals.set(bp, state);
      if (this.browser && typeof window.matchMedia === 'function') {
        const list = window.matchMedia(breakpointQuery(bp));
        const sig = state;
        const listener = (event: MediaQueryListEvent) => sig.set(event.matches);
        list.addEventListener('change', listener);
        this.destroyRef.onDestroy(() => list.removeEventListener('change', listener));
      }
    }
    return state.asReadonly();
  }

  /** Width in px of a breakpoint. */
  width(bp: Breakpoint): number {
    return BREAKPOINTS[bp];
  }

  private watch(query: string): Signal<boolean> {
    if (!this.browser || typeof window.matchMedia !== 'function') return signal(false).asReadonly();
    const list = window.matchMedia(query);
    const state = signal(list.matches);
    const listener = (event: MediaQueryListEvent) => state.set(event.matches);
    list.addEventListener('change', listener);
    this.destroyRef.onDestroy(() => list.removeEventListener('change', listener));
    return state.asReadonly();
  }

  private matches(bp: Breakpoint): boolean {
    return typeof window.matchMedia === 'function' ? window.matchMedia(breakpointQuery(bp)).matches : window.innerWidth >= BREAKPOINTS[bp];
  }
}
