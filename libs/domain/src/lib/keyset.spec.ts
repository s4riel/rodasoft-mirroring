import { clampKeysetLimit, decodeCursor, encodeCursor, keysetAfter, toCursorPage } from './keyset';

const ID = '01a2758c-4186-7da0-8729-3329093e1001';

describe('keyset pagination', () => {
  it('round-trips a cursor', () => {
    const at = new Date('2026-12-01T10:20:30.123Z');
    expect(decodeCursor(encodeCursor({ at, id: ID }))).toEqual({ at, id: ID });
  });

  it('rejects garbage cursors', () => {
    for (const bad of ['', 'abc', '%%%', encodeCursor({ at: new Date(), id: ID }).slice(0, 8)]) expect(decodeCursor(bad)).toBeNull();
    expect(decodeCursor(encodeURIComponent(JSON.stringify(['not a date', ID])))).toBeNull();
    expect(decodeCursor(encodeURIComponent(JSON.stringify(['2026-01-01T00:00:00Z', 'x'])))).toBeNull();
  });

  it('clamps the limit', () => {
    expect(clampKeysetLimit(undefined)).toBe(25);
    expect(clampKeysetLimit(0)).toBe(25);
    expect(clampKeysetLimit(NaN)).toBe(25);
    expect(clampKeysetLimit(500)).toBe(100);
    expect(clampKeysetLimit(10.9)).toBe(10);
  });

  it('builds the where fragment for (field DESC, id DESC)', () => {
    const at = new Date('2026-12-01T00:00:00Z');
    expect(keysetAfter('createdAt', { at, id: ID })).toEqual({ OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: ID } }] });
  });

  it('drops the probe row and emits a cursor only when there is more', () => {
    const rows = [1, 2, 3].map((n) => ({ n, at: new Date(2026, 0, 10 - n), id: ID }));
    const page = toCursorPage(rows, 2, (r) => r.n, (r) => ({ at: r.at, id: r.id }));
    expect(page.items).toEqual([1, 2]);
    expect(decodeCursor(page.nextCursor ?? '')?.at).toEqual(rows[1].at);
    const last = toCursorPage(rows.slice(0, 2), 2, (r) => r.n, (r) => ({ at: r.at, id: r.id }));
    expect(last.nextCursor).toBeNull();
  });
});
