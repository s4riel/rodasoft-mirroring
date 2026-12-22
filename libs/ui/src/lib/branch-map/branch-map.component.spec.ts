import { TestBed } from '@angular/core/testing';
import { BranchMapComponent } from './branch-map.component';
import { relativePositions, type MapPlace } from './branch-map.geometry';

const place = (id: string, latitude: number | null, longitude: number | null): MapPlace => ({
  id,
  name: `Sucursal ${id}`,
  latitude,
  longitude,
});

describe('relativePositions', () => {
  it('keeps north up and east right, numbering by the full list', () => {
    const [a, b] = relativePositions([
      place('a', -17.3, -66.2),
      place('x', null, null),
      place('b', -17.4, -66.0),
    ]);
    expect(a.number).toBe(1);
    expect(b.number).toBe(3);
    expect(a.x).toBeLessThan(b.x);
    expect(a.y).toBeLessThan(b.y);
  });

  it('centres a single located branch', () => {
    expect(relativePositions([place('a', -17.3, -66.2)])).toEqual([
      expect.objectContaining({ x: 50, y: 50 }),
    ]);
  });
});

describe('BranchMapComponent', () => {
  function render(places: MapPlace[]) {
    const fixture = TestBed.createComponent(BranchMapComponent);
    fixture.componentRef.setInput('places', places);
    fixture.detectChanges();
    return fixture;
  }

  it('selects a branch from its marker', () => {
    const fixture = render([place('a', -17.3, -66.2), place('b', -17.4, -66.0)]);
    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
    expect(Array.from(buttons, (b) => b.getAttribute('aria-label'))).toEqual(['Sucursal a', 'Sucursal b']);
    buttons[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selected()).toBe('b');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('says the location is pending instead of placing a branch without coordinates', () => {
    const el = render([place('a', null, null)]).nativeElement as HTMLElement;
    expect(el.querySelector('button')).toBeNull();
    expect(el.textContent).toContain('Ubicación exacta por confirmar');
    expect(el.textContent).toContain('Cochabamba: 1 sucursal');
  });
});
