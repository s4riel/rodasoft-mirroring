import { Injectable, signal } from '@angular/core';

/**
 * Tells the shell (header) that the current page opens with the full-bleed hero scene, so the header turns into transparent glass
 * on top of it. The Home sets it on init and clears it on destroy.
 */
@Injectable({ providedIn: 'root' })
export class ShellSceneService {
  readonly active = signal(false);
}
