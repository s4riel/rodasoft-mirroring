import { TestBed } from '@angular/core/testing';
import { RowActionComponent } from './row-action.component';

describe('RowActionComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(RowActionComponent);
    fixture.componentRef.setInput('items', [
      { key: 'view', label: 'Ver detalle', icon: 'eye' },
      { key: 'edit', label: 'Editar', icon: 'edit' },
    ]);
    fixture.componentRef.setInput('label', 'Acciones de TR-000123');
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const button = el.querySelector('.button') as HTMLButtonElement;
    const chosen: string[] = [];
    fixture.componentInstance.selected.subscribe((key) => chosen.push(key));
    return { fixture, el, button, chosen };
  }

  afterEach(() => document.body.replaceChildren());

  it('is a named button that opens the menu and reports it expanded', () => {
    const { fixture, el, button } = setup();
    expect(button.getAttribute('aria-label')).toBe('Acciones de TR-000123');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('rs-row-menu')).toBeNull();

    button.click();
    fixture.detectChanges();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelectorAll('[role="menuitem"]')).toHaveLength(2);
  });

  it('emits the key of the chosen item, closes the menu and gives the focus back to the button', () => {
    const { fixture, el, button, chosen } = setup();
    button.click();
    fixture.detectChanges();
    (el.querySelectorAll('[role="menuitem"]')[1] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(chosen).toEqual(['edit']);
    expect(el.querySelector('rs-row-menu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes with Escape and with a click outside', () => {
    const { fixture, el, button } = setup();
    button.click();
    fixture.detectChanges();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('rs-row-menu')).toBeNull();

    button.click();
    fixture.detectChanges();
    document.body.click();
    fixture.detectChanges();
    expect(el.querySelector('rs-row-menu')).toBeNull();
  });

  describe('placement', () => {
    /** jsdom has no layout: the button and the menu are given the rectangles a browser would measure. */
    function rect(top: number, bottom: number, left = 0, right = 0, height = bottom - top): DOMRect {
      return { top, bottom, left, right, height, width: right - left, x: left, y: top, toJSON: () => ({}) };
    }
    function openAt(buttonRect: DOMRect, menuHeight: number) {
      const ctx = setup();
      jest.spyOn(ctx.button, 'getBoundingClientRect').mockReturnValue(buttonRect);
      jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        return this.matches('.button') ? buttonRect : rect(0, menuHeight);
      });
      ctx.button.click();
      ctx.fixture.detectChanges();
      return { ...ctx, menu: ctx.el.querySelector('.menu') as HTMLElement };
    }
    afterEach(() => jest.restoreAllMocks());

    it('draws the menu fixed, right-aligned with the button and below it', async () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      const { fixture, menu } = openAt(rect(100, 136, 900, 936), 120);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(menu.style.right).toBe('64px');
      expect(menu.style.top).toBe('144px');
      expect(menu.classList.contains('placed')).toBe(true);
    });

    it('opens upward when there is no room below the button', async () => {
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      const { fixture, menu } = openAt(rect(740, 776, 900, 936), 160);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(menu.style.bottom).toBe('68px');
      expect(menu.style.top).toBe('');
    });

    it('closes on scroll and on resize', () => {
      const { fixture, el } = openAt(rect(100, 136, 900, 936), 120);
      window.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(el.querySelector('rs-row-menu')).toBeNull();

      el.querySelector<HTMLButtonElement>('.button')?.click();
      fixture.detectChanges();
      expect(el.querySelector('rs-row-menu')).not.toBeNull();
      window.dispatchEvent(new Event('resize'));
      fixture.detectChanges();
      expect(el.querySelector('rs-row-menu')).toBeNull();
    });
  });
});
