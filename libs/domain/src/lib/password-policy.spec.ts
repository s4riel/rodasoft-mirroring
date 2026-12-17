import { isStrongPassword, PASSWORD_MIN } from './password-policy';

describe('isStrongPassword', () => {
  it('needs the minimum length, letters and digits', () => {
    expect(PASSWORD_MIN).toBe(10);
    expect(isStrongPassword('abcdefgh1')).toBe(false);
    expect(isStrongPassword('abcdefghij')).toBe(false);
    expect(isStrongPassword('1234567890')).toBe(false);
    expect(isStrongPassword('abcdefghi1')).toBe(true);
  });
  it('refuses non strings and very long values', () => {
    expect(isStrongPassword(undefined)).toBe(false);
    expect(isStrongPassword('a1'.repeat(101))).toBe(false);
  });
});
