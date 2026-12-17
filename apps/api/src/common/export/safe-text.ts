/** A cell that would start a formula in a spreadsheet is written as text (names and notes are free text). */
export const safeText = (value: string | null | undefined): string => {
  const text = value ?? '';
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
};
