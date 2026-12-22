import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';

/**
 * Reveals its content as the visitor scrolls to it. The content is always rendered and visible on the server and without JavaScript;
 * only what is still below the screen in the browser is hidden until it comes into view. With "reduce motion" nothing is hidden.
 */
@Component({
  selector: 'rs-reveal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-reveal]': 'state()' },
  templateUrl: './reveal.component.html',
  styleUrl: './reveal.component.scss',
})
export class RevealComponent {
  protected readonly state = signal<'pending' | 'shown' | null>(null);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const view = host.ownerDocument.defaultView;
      if (
        !view ||
        !('IntersectionObserver' in view) ||
        view.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      )
        return;
      if (host.getBoundingClientRect().top < view.innerHeight) return;
      this.state.set('pending');
      const observer = new view.IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          this.state.set('shown');
          observer.disconnect();
        },
        { rootMargin: '0px 0px -10% 0px' },
      );
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }
}
