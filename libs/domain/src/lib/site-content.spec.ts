import { CONTENT_FILE_PATTERN, isSafeLink, parseContent, whatsappUrl, youtubeId } from './site-content';

describe('parseContent', () => {
  it('splits headings, paragraphs and lists', () => {
    expect(parseContent('## Título\nUna línea\nque sigue.\n\n- uno\n- dos\nFinal')).toEqual([
      { type: 'heading', text: 'Título' },
      { type: 'paragraph', text: 'Una línea que sigue.' },
      { type: 'list', items: ['uno', 'dos'] },
      { type: 'paragraph', text: 'Final' },
    ]);
  });

  it('keeps markup as plain text', () => {
    expect(parseContent('<script>alert(1)</script>')).toEqual([
      { type: 'paragraph', text: '<script>alert(1)</script>' },
    ]);
  });
});

describe('youtubeId', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
  ])('reads %s', (url) => expect(youtubeId(url)).toBe('dQw4w9WgXcQ'));

  it.each([
    'http://youtu.be/dQw4w9WgXcQ',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be/short',
    'javascript:alert(1)',
  ])('refuses %s', (url) => expect(youtubeId(url)).toBeNull());
});

describe('isSafeLink', () => {
  it('takes site paths and https addresses only', () => {
    for (const ok of ['/', '/productos?marca=skf', 'https://example.com/a'])
      expect(isSafeLink(ok)).toBe(true);
    for (const bad of [
      '//evil.com',
      '/\\evil.com',
      'http://example.com',
      'javascript:alert(1)',
      'productos',
      '/a b',
    ])
      expect(isSafeLink(bad)).toBe(false);
  });
});

describe('content helpers', () => {
  it('builds the WhatsApp address with the message', () => {
    expect(whatsappUrl('59170000000', 'Hola, ¿stock?')).toBe(
      'https://wa.me/59170000000?text=Hola%2C%20%C2%BFstock%3F',
    );
  });

  it('serves only the files the content editor uploaded', () => {
    expect(CONTENT_FILE_PATTERN.test('web-0a1b2c3d_v1.webp')).toBe(true);
    expect(CONTENT_FILE_PATTERN.test('SKF-6205_v1.webp')).toBe(false);
    expect(CONTENT_FILE_PATTERN.test('web-a_v1.pdf')).toBe(false);
  });
});
