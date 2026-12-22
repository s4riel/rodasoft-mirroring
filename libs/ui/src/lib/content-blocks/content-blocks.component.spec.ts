import { TestBed } from '@angular/core/testing';
import { ContentBlocksComponent } from './content-blocks.component';

describe('ContentBlocksComponent', () => {
  it('renders headings, paragraphs and lists, with markup left as text', () => {
    const fixture = TestBed.createComponent(ContentBlocksComponent);
    fixture.componentRef.setInput('blocks', [
      { type: 'heading', text: 'Título' },
      { type: 'paragraph', text: '<img src=x onerror=alert(1)>' },
      { type: 'list', items: ['uno', 'dos'] },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('h2')?.textContent).toBe('Título');
    expect(el.querySelectorAll('li')).toHaveLength(2);
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('p')?.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});
