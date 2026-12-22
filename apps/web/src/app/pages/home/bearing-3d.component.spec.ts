import { TestBed } from '@angular/core/testing';
import { Bearing3dComponent } from './bearing-3d.component';

describe('Bearing3dComponent', () => {
  it('keeps the SVG fallback visible when WebGL is not available', async () => {
    const fixture = TestBed.createComponent(Bearing3dComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('rs-bearing-hero svg')).not.toBeNull();
    expect(el.querySelector('canvas')).not.toBeNull();
    // jsdom has no WebGL: the scene never goes live
    await new Promise((r) => setTimeout(r, 50));
    expect(el.classList.contains('is-live')).toBe(false);
    fixture.destroy();
  });
});
