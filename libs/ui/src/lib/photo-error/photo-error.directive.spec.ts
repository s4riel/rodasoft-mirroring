import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PhotoErrorDirective } from './photo-error.directive';

@Component({
  imports: [PhotoErrorDirective],
  template: `<img src="/p.jpg" alt="" (rsPhotoError)="failures = failures + 1" />`,
})
class HostComponent {
  failures = 0;
}

describe('PhotoErrorDirective', () => {
  const stub = (complete: boolean, naturalWidth: number) => {
    jest.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(complete);
    jest.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(naturalWidth);
  };
  const render = async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    return fixture;
  };
  afterEach(() => jest.restoreAllMocks());

  it('reports a photo that had already failed when the page became interactive', async () => {
    stub(true, 0);
    expect((await render()).componentInstance.failures).toBe(1);
  });

  it('does not report a loaded photo nor one still loading', async () => {
    stub(true, 320);
    expect((await render()).componentInstance.failures).toBe(0);
    stub(false, 0);
    expect((await render()).componentInstance.failures).toBe(0);
  });

  it('reports a photo that fails later', async () => {
    stub(false, 0);
    const fixture = await render();
    (fixture.nativeElement as HTMLElement).querySelector('img')?.dispatchEvent(new Event('error'));
    expect(fixture.componentInstance.failures).toBe(1);
  });
});
