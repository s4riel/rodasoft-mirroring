import { TestBed } from '@angular/core/testing';
import type { StorePartGlyph } from '@rodasoft/domain';
import { PartGlyphComponent } from './part-glyph.component';

describe('PartGlyphComponent', () => {
  it('draws a different, decorative picture for each family, a bearing by default', async () => {
    const fixture = TestBed.createComponent(PartGlyphComponent);
    const el = fixture.nativeElement as HTMLElement;
    await fixture.whenStable();
    expect(el.getAttribute('data-kind')).toBe('bearing');
    expect(el.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const kinds: StorePartGlyph[] = ['bearing', 'seal', 'belt', 'chain', 'lubricant', 'tool', 'coupling', 'box'];
    const drawings = new Set<string>();
    for (const kind of kinds) {
      fixture.componentRef.setInput('kind', kind);
      await fixture.whenStable();
      drawings.add(el.querySelector('svg')?.innerHTML ?? '');
    }
    expect(drawings.size).toBe(kinds.length);
  });
});
