/**
 * Amounts of the money input and the entry grid, as decimal text with two decimals and as whole cents (`bigint`), so no float ever touches money.
 */

/** `"1.234,50"`, `"1234.5"` or `"1234,5"` as `"1234.50"`; `null` when the text is not an amount of at most 12 integer digits. Empty text is `""`. */
export function parseAmount(text: string): string | null {
  const raw = text.replace(/\s/g, '');
  if (raw === '') return '';
  // the last comma is the decimal mark when there is one; otherwise a single dot with at most two decimals is
  const comma = raw.lastIndexOf(',');
  let integer: string;
  let fraction = '';
  if (comma >= 0) {
    integer = raw.slice(0, comma).replace(/\./g, '');
    fraction = raw.slice(comma + 1);
  } else {
    const dots = raw.split('.');
    if (dots.length === 2 && (dots[1] ?? '').length <= 2) {
      integer = dots[0] ?? '';
      fraction = dots[1] ?? '';
    } else {
      integer = raw.replace(/\./g, '');
    }
  }
  if (!/^\d*$/.test(integer) || !/^\d{0,2}$/.test(fraction)) return null;
  if (integer.length > 12) return null;
  const whole = integer.replace(/^0+(?=\d)/, '') || '0';
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

/** `"1234.50"` as `123450n`. Anything that is not an amount counts as zero. */
export function toCents(amount: string | null | undefined): bigint {
  const parsed = parseAmount(amount ?? '');
  if (!parsed) return 0n;
  return BigInt(parsed.replace('.', ''));
}

/** `123450n` as `"1234.50"` (a negative amount keeps its sign). */
export function fromCents(cents: bigint): string {
  const negative = cents < 0n;
  const digits = (negative ? -cents : cents).toString().padStart(3, '0');
  return `${negative ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** `"1234.50"` as `1.234,50`, the way Bolivia writes it. */
export function formatAmount(amount: string | null | undefined): string {
  const parsed = parseAmount(amount ?? '');
  if (!parsed) return '';
  const [integer = '0', fraction = '00'] = parsed.split('.');
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${fraction}`;
}
