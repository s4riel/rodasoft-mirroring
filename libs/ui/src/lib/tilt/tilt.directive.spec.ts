import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TiltDirective } from './tilt.directive';

@Component({ imports: [TiltDirective], template: `<div rsTilt id="t"></div>` })
class HostComponent {}

function pointer(type: string, init: { clientX?: number; clientY?: number; pointerType: string }): Event {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, init);
  return e;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

describe('TiltDirective', () => {
  it('writes the tilt variables for a mouse and clears them on leave', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#t');
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    el.dispatchEvent(pointer('pointerenter', { pointerType: 'mouse' }));
    el.dispatchEvent(pointer('pointermove', { clientX: 100, clientY: 0, pointerType: 'mouse' }));
    expect(el.style.getPropertyValue('--tilt-y')).toBe(''); // written in the next animation frame, not per event
    await nextFrame();
    expect(el.style.getPropertyValue('--tilt-y')).toBe('9.00deg');
    expect(el.style.getPropertyValue('--tilt-x')).toBe('9.00deg');
    el.dispatchEvent(new Event('pointerleave'));
    expect(el.style.getPropertyValue('--tilt-y')).toBe('');
  });

  it('coalesces several moves into one write per frame', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#t');
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    const write = jest.spyOn(el.style, 'setProperty');
    for (const x of [10, 40, 100]) el.dispatchEvent(pointer('pointermove', { clientX: x, clientY: 0, pointerType: 'mouse' }));
    await nextFrame();
    expect(write).toHaveBeenCalledTimes(4); // four variables, once
    expect(el.style.getPropertyValue('--tilt-y')).toBe('9.00deg'); // the last position wins
  });

  it('ignores touch pointers', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#t');
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    el.dispatchEvent(pointer('pointermove', { clientX: 50, clientY: 50, pointerType: 'touch' }));
    expect(el.style.getPropertyValue('--tilt-y')).toBe('');
  });
});
