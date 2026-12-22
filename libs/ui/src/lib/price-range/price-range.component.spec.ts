import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { PriceRangeComponent, PriceRangeValue } from './price-range.component';

@Component({
  imports: [PriceRangeComponent, ReactiveFormsModule],
  template: `<rs-price-range
    [formControl]="control"
    [min]="0"
    [max]="500"
    label="Precio"
    lowLabel="Mínimo"
    highLabel="Máximo"
    prefix="Bs"
    (committed)="commits.push($event)"
  />`,
})
class HostComponent {
  control = new FormControl<PriceRangeValue>([50, 300], { nonNullable: true });
  readonly commits: PriceRangeValue[] = [];
}

describe('PriceRangeComponent', () => {
  it('shows the two values from the form control', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const nums = fixture.nativeElement.querySelectorAll('input.num') as NodeListOf<HTMLInputElement>;
    expect(nums[0].value).toBe('50');
    expect(nums[1].value).toBe('300');
    expect(fixture.nativeElement.querySelector('.label')?.textContent).toContain('Precio');
    expect(fixture.nativeElement.querySelectorAll('input[type="range"]').length).toBe(2);
  });

  it('updates the control and keeps from <= to', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const nums = fixture.nativeElement.querySelectorAll('input.num') as NodeListOf<HTMLInputElement>;
    nums[0].value = '120';
    nums[0].dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(fixture.componentInstance.control.value).toEqual([120, 300]);
    nums[0].value = '450';
    nums[0].dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(fixture.componentInstance.control.value).toEqual([300, 300]);
    nums[1].value = '9999';
    nums[1].dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(fixture.componentInstance.control.value).toEqual([300, 500]);
  });

  it('follows the drag but commits once, on release', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const high = fixture.nativeElement.querySelectorAll('input[type="range"]')[1] as HTMLInputElement;
    for (const v of ['250', '200', '150']) {
      high.value = v;
      high.dispatchEvent(new Event('input'));
    }
    expect(fixture.componentInstance.control.value).toEqual([50, 150]);
    expect(fixture.componentInstance.commits).toEqual([]);
    high.dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.commits).toEqual([[50, 150]]);
  });

  it('stops a thumb at the other one and keeps the low one reachable at the end', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.control.setValue([50, 500]);
    await fixture.whenStable();
    const thumbs = fixture.nativeElement.querySelectorAll('input[type="range"]') as NodeListOf<HTMLInputElement>;
    thumbs[1].value = '20';
    thumbs[1].dispatchEvent(new Event('input'));
    expect(thumbs[1].value).toBe('50');
    fixture.componentInstance.control.setValue([500, 500]);
    fixture.detectChanges();
    expect(thumbs[0].classList).toContain('on-top');
  });

  it('puts an emptied field back at its end of the range', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const nums = fixture.nativeElement.querySelectorAll('input.num') as NodeListOf<HTMLInputElement>;
    nums[1].value = '';
    nums[1].dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.control.value).toEqual([50, 500]);
    expect(nums[1].value).toBe('500');
  });

  it('disables every input', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.control.disable();
    await fixture.whenStable();
    const inputs = fixture.nativeElement.querySelectorAll('input') as NodeListOf<HTMLInputElement>;
    expect(inputs.length).toBe(4);
    inputs.forEach((i) => expect(i.disabled).toBe(true));
  });
});
