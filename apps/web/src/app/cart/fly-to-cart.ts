/** Length of the flight; the mini cart opens when it lands. */
export const FLIGHT_MS = 450;

/**
 * A dot that travels from the button pressed to the cart icon on screen. Returns how long it takes: 0 when there is nothing to
 * show (no source or target, no animation support, or the buyer asked for less motion). `pressed` is the button of the click:
 * Safari does not focus a button when it is clicked, so the focused element only stands in when none is given.
 */
export function flyToCart(document: Document, pressed?: Element | null): number {
  const window = document.defaultView;
  const source = pressed ?? document.activeElement;
  if (!window || !source || source === document.body) return 0;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches !== false) return 0;
  const target = Array.from(document.querySelectorAll<HTMLElement>('[data-cart-target]')).find((el) => el.getClientRects().length > 0);
  if (!target) return 0;
  const dot = document.createElement('span');
  if (typeof dot.animate !== 'function') return 0;

  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2;
  dot.className = 'rs-cart-flight';
  dot.setAttribute('aria-hidden', 'true');
  dot.style.left = `${x}px`;
  dot.style.top = `${y}px`;
  document.body.appendChild(dot);
  const dx = to.left + to.width / 2 - x;
  const dy = to.top + to.height / 2 - y;
  const flight = dot.animate(
    [
      { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.4)`, opacity: 0.7 },
    ],
    { duration: FLIGHT_MS, easing: 'cubic-bezier(0.4, 0, 0.6, 1)' },
  );
  flight.onfinish = flight.oncancel = () => dot.remove();
  return FLIGHT_MS;
}
