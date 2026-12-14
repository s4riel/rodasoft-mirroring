/**
 * The statements as tables for the legal files (Excel and PDF) and for the inventory book. Money is written as decimal text, negative figures with a minus.
 */
import type { BalanceSheetResponse, CashFlowResponse, CashFlowSection, EquityChangesResponse, IncomeStatementResponse, StatementAmount, TrialBalanceResponse } from '@rodasoft/domain';
import { dmy } from '../books/book-pdf';
import type { TableColumn, TableRow, TableSpec } from '../books/table-files';

const pct = (value: string | null): string => (value === null ? '' : `${value} %`);

/** The columns after the account name: current, and with the comparative previous, variation and percentage. */
const amountColumns = (compare: boolean, current: string, previous: string): TableColumn[] =>
  compare
    ? [
        { header: current, width: 78 },
        { header: previous, width: 78 },
        { header: 'Variación', width: 78 },
        { header: '%', width: 48 },
      ]
    : [{ header: current, width: 90 }];

const amountCells = (amount: StatementAmount, compare: boolean): string[] =>
  compare ? [amount.current, amount.previous ?? '', amount.variation ?? '', pct(amount.variationPct)] : [amount.current];

export function balanceSheetTable(sheet: BalanceSheetResponse): TableSpec {
  const compare = sheet.previousDate !== null;
  const rows: TableRow[] = sheet.rows.map((row) => ({
    cells: [`${row.code ? `${row.code} ` : ''}${row.name}`, ...amountCells(row, compare)],
    bold: row.level <= 2,
    indent: Math.max(0, row.level - 1),
  }));
  const total = (label: string, amount: StatementAmount): TableRow => ({ cells: [label, ...amountCells(amount, compare)], bold: true });
  rows.push(total('Total Pasivo + Patrimonio', sheet.totals.liabilitiesAndEquity));
  return {
    columns: [{ header: 'Cuenta', width: 0 }, ...amountColumns(compare, dmy(sheet.date), sheet.previousDate ? dmy(sheet.previousDate) : '')],
    rows,
    notes: [sheet.balanced ? 'Cuadrado: Activo = Pasivo + Patrimonio.' : 'Descuadrado: Activo ≠ Pasivo + Patrimonio.'],
  };
}

export function incomeStatementTable(statement: IncomeStatementResponse): TableSpec {
  const compare = statement.previousFrom !== null;
  const rows: TableRow[] = [];
  const subtotal = (label: string, amount: StatementAmount): void => {
    rows.push({ cells: [label, ...amountCells(amount, compare)], bold: true });
  };
  const after: Partial<Record<string, [string, keyof IncomeStatementResponse['subtotals']]>> = {
    SALES_DEDUCTIONS: ['Ventas netas', 'netSales'],
    COST_OF_SALES: ['Utilidad bruta', 'grossProfit'],
    OPERATING_EXPENSE: ['Resultado operativo', 'operatingResult'],
    UNCLASSIFIED: ['Resultado antes de impuestos', 'resultBeforeTax'],
  };
  for (const section of statement.sections) {
    const empty = section.rows.length === 0;
    if (!empty) {
      rows.push({ cells: [section.label, ...amountCells(section.total, compare)], bold: true });
      for (const row of section.rows) rows.push({ cells: [`${row.code} ${row.name}`, ...amountCells(row, compare)], indent: Math.max(1, row.level - 1) });
    }
    const marker = after[section.section];
    if (marker) subtotal(marker[0], statement.subtotals[marker[1]]);
  }
  subtotal('Resultado neto', statement.subtotals.netResult);
  const notes: string[] = [];
  if (statement.costCenter) notes.push(`Centro de costo: ${statement.costCenter.code} ${statement.costCenter.name}. Las líneas sin centro de costo suman ${statement.untaggedResult ?? '0.00'} y no están incluidas.`);
  if (statement.unclassified.length > 0) notes.push(`Cuentas sin sección del estado (incluidas en Otros): ${statement.unclassified.map((account) => account.code).join(', ')}.`);
  return {
    columns: [
      { header: 'Concepto', width: 0 },
      ...amountColumns(compare, `${dmy(statement.from)} al ${dmy(statement.to)}`, statement.previousFrom && statement.previousTo ? `${dmy(statement.previousFrom)} al ${dmy(statement.previousTo)}` : ''),
    ],
    rows,
    notes,
  };
}

export function equityTable(matrix: EquityChangesResponse): TableSpec {
  const columns: TableColumn[] = [
    { header: 'Concepto', width: 0 },
    ...matrix.columns.map((column) => ({ header: column.name, width: Math.floor(372 / (matrix.columns.length + 1)) })),
    { header: 'Total', width: Math.floor(372 / (matrix.columns.length + 1)) },
  ];
  return {
    columns,
    rows: matrix.rows.map((row) => ({ cells: [row.label, ...row.cells, row.total], bold: row.key === 'OPENING' || row.key === 'CLOSING' })),
    notes: [matrix.balanced ? 'El saldo final coincide con el patrimonio del Balance General.' : 'El saldo final NO coincide con el patrimonio del Balance General.'],
  };
}

export function cashFlowTable(flow: CashFlowResponse): TableSpec {
  const rows: TableRow[] = [];
  const section = (title: string, data: CashFlowSection, totalLabel: string): void => {
    rows.push({ cells: [title, ''], bold: true });
    for (const line of data.lines) rows.push({ cells: [`${line.code} ${line.name}`, line.amount], indent: 1 });
    rows.push({ cells: [totalLabel, data.total], bold: true });
  };
  rows.push({ cells: ['Actividades de operación', ''], bold: true });
  rows.push({ cells: ['Resultado neto de la gestión', flow.netResult], indent: 1 });
  for (const line of flow.adjustments.lines) rows.push({ cells: [`${line.code} ${line.name}`, line.amount], indent: 1 });
  for (const line of flow.workingCapital.lines) rows.push({ cells: [`${line.code} ${line.name}`, line.amount], indent: 1 });
  rows.push({ cells: ['Flujo de efectivo de operación', flow.operatingTotal], bold: true });
  section('Actividades de inversión', flow.investing, 'Flujo de efectivo de inversión');
  section('Actividades de financiamiento', flow.financing, 'Flujo de efectivo de financiamiento');
  rows.push({ cells: ['Variación neta del efectivo', flow.netChange], bold: true });
  rows.push({ cells: ['Efectivo al inicio', flow.cashStart] });
  rows.push({ cells: ['Efectivo al cierre', flow.cashEnd] });
  rows.push({ cells: ['Diferencia', flow.difference], bold: true });
  const notes = flow.unclassified.length > 0 ? [`Cuentas sin clasificar en el flujo de efectivo: ${flow.unclassified.map((account) => account.code).join(', ')}.`] : [];
  return { columns: [{ header: 'Concepto', width: 0 }, { header: 'Bs', width: 100 }], rows, notes };
}

export function trialBalanceTable(report: TrialBalanceResponse): TableSpec {
  const rows: TableRow[] = report.rows.map((row) => ({ cells: [`${row.code} ${row.name}`, row.debit, row.credit, row.debtor, row.creditor], bold: row.level === 1, indent: Math.max(0, row.level - 1) }));
  const { totals } = report;
  rows.push({ cells: ['TOTAL', totals.debit, totals.credit, totals.debtor, totals.creditor], bold: true });
  return {
    columns: [
      { header: 'Cuenta', width: 0 },
      { header: 'Sumas Debe', width: 70 },
      { header: 'Sumas Haber', width: 70 },
      { header: 'Saldo Deudor', width: 70 },
      { header: 'Saldo Acreedor', width: 70 },
    ],
    rows,
    notes: [report.balanced ? 'Cuadrado' : 'Descuadrado'],
  };
}
