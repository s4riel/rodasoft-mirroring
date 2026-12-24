import { flyToCart, FLIGHT_MS } from './fly-to-cart';

describe('flyToCart', () => {
  const rect = (left: number) => ({ left, top: 0, width: 10, height: 10 }) as DOMRect;
  let button: HTMLButtonElement;
  let animate: jest.Mock;

  beforeEach(() => {
    document.body.innerHTML = '<a data-cart-target></a><button></button>';
    const target = document.querySelector<HTMLElement>('a')!;
    target.getClientRects = () => [rect(100)] as unknown as DOMRectList;
    target.getBoundingClientRect = () => rect(100);
    button = document.querySelector('button')!;
    button.getBoundingClientRect = () => rect(20);
    animate = jest.fn(() => ({}));
    HTMLElement.prototype.animate = animate;
    window.matchMedia = jest.fn(() => ({ matches: false }) as MediaQueryList);
  });
  afterEach(() => {
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    document.body.innerHTML = '';
  });

  it('starts at the pressed button even when the browser did not focus it', () => {
    expect(document.activeElement).toBe(document.body);
    expect(flyToCart(document, button)).toBe(FLIGHT_MS);
    expect(document.querySelector<HTMLElement>('.rs-cart-flight')?.style.left).toBe('25px');
  });

  it('falls back to the focused element, and stays still without one', () => {
    expect(flyToCart(document)).toBe(0);
    button.focus();
    expect(flyToCart(document)).toBe(FLIGHT_MS);
  });

  it('stays still when the buyer asked for less motion', () => {
    window.matchMedia = jest.fn(() => ({ matches: true }) as MediaQueryList);
    expect(flyToCart(document, button)).toBe(0);
    expect(animate).not.toHaveBeenCalled();
  });
});
