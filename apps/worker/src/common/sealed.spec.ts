import { createCipheriv, randomBytes } from 'node:crypto';
import { openSealed } from './sealed';

const KEY = Buffer.alloc(32, 7).toString('base64');

/** Seals like the API's `SecretsService.encrypt` (v1.<iv>.<tag>.<data>, base64url). */
function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(KEY, 'base64'), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

describe('openSealed', () => {
  it('opens what the API sealed', () => {
    expect(openSealed(seal('token-123_abc'), KEY)).toBe('token-123_abc');
  });

  it('refuses a missing or short key, and a value that was tampered with', () => {
    expect(() => openSealed(seal('x'), '')).toThrow('SECRETS_KEY');
    const sealed = seal('x').split('.');
    sealed[3] = Buffer.from('tampered').toString('base64url');
    expect(() => openSealed(sealed.join('.'), KEY)).toThrow();
  });
});
