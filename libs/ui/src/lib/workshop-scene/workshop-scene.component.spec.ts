import { TestBed } from '@angular/core/testing';
import { WorkshopSceneComponent } from './workshop-scene.component';

describe('WorkshopSceneComponent', () => {
  it('is decorative and carries its variant', async () => {
    const fixture = TestBed.createComponent(WorkshopSceneComponent);
    fixture.componentRef.setInput('variant', 'bench');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.getAttribute('data-variant')).toBe('bench');
    expect(el.querySelector('.photo')).not.toBeNull();
  });
});
