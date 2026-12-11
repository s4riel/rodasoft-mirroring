import { afterNextRender, DestroyRef, Directive, ElementRef, inject, input } from '@angular/core';

const ACTIVE = '[aria-selected="true"], [aria-current="page"], [aria-current="true"], .active, .current';

/**
 * Horizontal scroller for a strip that may not fit (tabs, sub-navigation, chips): snap scrolling, no scrollbar, a fade at the edge that still
 * has content, and the active item (`aria-selected`, `aria-current` or `.active`) brought into view whenever it changes.
 * The fade is driven by the `data-fade-start` / `data-fade-end` attributes set here and styled by `.rs-scroll-x` in the global base styles.
 */
@Directive({
  selector: '[rsScrollX]',
  host: { class: 'rs-scroll-x' },
})
export class ScrollXDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Set to false to keep the fade but not move the active item into view. */
  readonly followActive = input(true, { alias: 'rsScrollXFollowActive' });

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const update = () => this.updateFade();
      this.el.addEventListener('scroll', update, { passive: true });
      const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
      resize?.observe(this.el);
      const mutation =
        typeof MutationObserver === 'function'
          ? new MutationObserver(() => {
              update();
              if (this.followActive()) this.revealActive();
            })
          : null;
      mutation?.observe(this.el, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'aria-current', 'class'] });
      destroyRef.onDestroy(() => {
        this.el.removeEventListener('scroll', update);
        resize?.disconnect();
        mutation?.disconnect();
      });
      update();
      if (this.followActive()) this.revealActive();
    });
  }

  private updateFade(): void {
    const { scrollLeft, clientWidth, scrollWidth } = this.el;
    const start = Math.abs(scrollLeft) > 1;
    const end = Math.abs(scrollLeft) + clientWidth < scrollWidth - 1;
    this.toggle('data-fade-start', start);
    this.toggle('data-fade-end', end);
  }

  private toggle(name: string, on: boolean): void {
    if (on !== this.el.hasAttribute(name)) {
      if (on) this.el.setAttribute(name, '');
      else this.el.removeAttribute(name);
    }
  }

  private revealActive(): void {
    const active = this.el.querySelector<HTMLElement>(ACTIVE);
    active?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }
}
