import { InjectionToken } from '@angular/core';

/**
 * Provided by every container that clips its content (modal, drawer): an `rs-select` inside it draws its list fixed to the
 * viewport, so the list floats above the container instead of making its body scroll.
 */
export const RS_FLOATING_LAYER = new InjectionToken<boolean>('RS_FLOATING_LAYER');
