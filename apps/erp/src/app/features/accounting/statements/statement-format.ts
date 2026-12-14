import { signedMoney } from '../books/book-format';

/** `12.5` as `12,5 %`; nothing when there is no figure to compare against. */
export function percentText(value: string | null | undefined): string {
  return value === null || value === undefined ? '' : `${value.replace('.', ',')} %`;
}

/** A figure of a statement, or nothing when it is absent (the comparative is off). */
export function figure(value: string | null | undefined): string {
  return value === null || value === undefined ? '' : signedMoney(value);
}

/** The file name of an export: `balance-general-2026-12-31.xlsx`. */
export const fileName = (base: string, format: 'xlsx' | 'pdf'): string => `${base}.${format}`;
