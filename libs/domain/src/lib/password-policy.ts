/** Password rules shared by the API (DTOs) and the ERP (validators). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

/** At least `PASSWORD_MIN` characters (at most `PASSWORD_MAX`), with letters and digits. */
export function isStrongPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= PASSWORD_MIN && value.length <= PASSWORD_MAX && /[A-Za-z]/.test(value) && /\d/.test(value);
}
