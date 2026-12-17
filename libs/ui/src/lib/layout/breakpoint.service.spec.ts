import { TestBed } from '@angular/core/testing';
import { BreakpointService } from './breakpoint.service';
import { BREAKPOINTS } from './breakpoints';

type Listener = (event: { matches: boolean }) => void;

function mockViewport(width: number, coarse = false) {
  const listeners = new Map<string, Set<Listener>>();
  const matches = (query: string) => {
    if (query.includes('pointer: coarse')) return coarse;
    const min = /min-width:\s*(\d+)px/.exec(query);
    return min ? width >= Number(min[1]) : false;
  };
  window.matchMedia = ((query: string) => ({
    media: query,
    get matches() {
      return matches(query);
    },
    addEventListener: (_: string, l: Listener) => {
      if (!listeners.has(query)) listeners.set(query, new Set());
      listeners.get(query)?.add(l);
    },
    removeEventListener: (_: string, l: Listener) => listeners.get(query)?.delete(l),
  })) as unknown as typeof window.matchMedia;
  return {
    setCoarse(next: boolean) {
      coarse = next;
      for (const [query, set] of listeners) set.forEach((l) => l({ matches: matches(query) }));
    },
    resize(next: number) {
      width = next;
      for (const [query, set] of listeners) set.forEach((l) => l({ matches: matches(query) }));
    },
  };
}

describe('BreakpointService', () => {
  it('classifies phone, tablet and desktop widths', () => {
    mockViewport(375);
    const phone = TestBed.inject(BreakpointService);
    expect(phone.isMobile()).toBe(true);
    expect(phone.isTablet()).toBe(false);
    expect(phone.isDesktop()).toBe(false);

    TestBed.resetTestingModule();
    mockViewport(BREAKPOINTS.md);
    const tablet = TestBed.inject(BreakpointService);
    expect(tablet.isTablet()).toBe(true);
    expect(tablet.isMobile()).toBe(false);

    TestBed.resetTestingModule();
    mockViewport(1440);
    expect(TestBed.inject(BreakpointService).isDesktop()).toBe(true);
  });

  it('reacts to viewport changes', () => {
    const viewport = mockViewport(375);
    const service = TestBed.inject(BreakpointService);
    const lg = service.up('lg');
    expect(lg()).toBe(false);
    viewport.resize(1280);
    expect(lg()).toBe(true);
    expect(service.isDesktop()).toBe(true);
  });

  it('reports a coarse pointer (a finger) and follows it when it changes', () => {
    const viewport = mockViewport(1280, true);
    const service = TestBed.inject(BreakpointService);
    expect(service.isCoarsePointer()).toBe(true);
    viewport.setCoarse(false);
    expect(service.isCoarsePointer()).toBe(false);
  });

  it('reports a fine pointer where there is no matchMedia', () => {
    (window as { matchMedia?: unknown }).matchMedia = undefined;
    expect(TestBed.inject(BreakpointService).isCoarsePointer()).toBe(false);
  });
});
