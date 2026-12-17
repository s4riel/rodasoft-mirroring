import type { ReportFormat } from '@rodasoft/domain';

/** `2026-12-31` as `31/12/2026`. */
export const dmy = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/** The file name of a report: `ventas-resumen-2026-12-01-2026-12-31.xlsx`. */
export const reportFilename = (base: string, from: string, to: string, format: ReportFormat): string => `${base}-${from}-${to}.${format}`;
