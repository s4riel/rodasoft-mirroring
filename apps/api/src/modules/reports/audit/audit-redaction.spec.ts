import { redactAudit, REDACTED } from './audit-redaction';

describe('redactAudit', () => {
  it('hides credentials at any depth and keeps the rest', () => {
    const out = redactAudit({ name: 'Ana', passwordHash: 'x', nested: { apiKey: 'k', list: [{ refreshToken: 't', ok: 1 }] }, status: 'ACTIVE' });
    expect(out).toEqual({ name: 'Ana', passwordHash: REDACTED, nested: { apiKey: REDACTED, list: [{ refreshToken: REDACTED, ok: 1 }] }, status: 'ACTIVE' });
  });

  it('passes plain values and null through', () => {
    expect(redactAudit(null)).toBeNull();
    expect(redactAudit('text')).toBe('text');
    expect(redactAudit([1, 2])).toEqual([1, 2]);
  });
});
