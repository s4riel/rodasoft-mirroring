import { afterNextRender, Directive, ElementRef, inject, output } from '@angular/core';

/**
 * `(rsPhotoError)` on an `<img>`: the photo did not load. Unlike the native `error` event it also reports a photo of the server-rendered
 * page that failed before Angular took over, when nobody was listening yet.
 */
@Directive({
  selector: 'img[rsPhotoError]',
  host: { '(error)': 'rsPhotoError.emit()' },
})
export class PhotoErrorDirective {
  readonly rsPhotoError = output<void>();

  constructor() {
    const img = inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;
    // a lazy photo that has not started is not `complete`, so it is not taken for a failure
    afterNextRender(() => {
      if (img.getAttribute('src') && img.complete && img.naturalWidth === 0) this.rsPhotoError.emit();
    });
  }
}
