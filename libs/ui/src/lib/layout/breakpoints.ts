/** Breakpoint scale, in px. Mirror of `$breakpoints` in libs/ui/src/styles/_breakpoints.scss: change both together. */
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
} as const;

export type Breakpoint = keyof typeof BREAKPOINTS;

/** `min-width` media query of a breakpoint (same as the SCSS `up()` mixin). */
export const breakpointQuery = (bp: Breakpoint): string => `(min-width: ${BREAKPOINTS[bp]}px)`;
