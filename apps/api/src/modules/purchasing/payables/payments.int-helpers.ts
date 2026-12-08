/** `2026-11-20` plus `days` (negative to go back), as a La Paz calendar day. Shared by the payables integration specs. */
export function addDays(day: string, days: number): string {
  const moment = new Date(`${day}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}
