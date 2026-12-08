/**
 * What a customer owes on credit sales (HU-VEN-34, decision #53), kept as the shape the POS, the CRM and the credit endpoint read. Since receivables
 * (HU-CON-03) the figures come from open items (`receivables.ts`): each credit sale owes what its `CREDIT` payment says, less the part of its returns
 * that was never collected (`creditReduction`, not the whole return: a sale paid half in cash only owes less by what exceeds that cash), less what
 * the collections applied, and nothing when the sale was cancelled.
 */
import { customerReceivable, openItemOwed, type CustomerReceivable } from './receivables';
import { Decimal } from './money';
import type { SaleStatus } from './state-machine';

/** One credit sale as the balance reads it. Money values are decimal strings. */
export interface CreditSaleFigures {
  status: SaleStatus;
  /** The `CREDIT` payment: what the customer was to pay. */
  amount: string;
  /** The day the balance falls due, `YYYY-MM-DD`. */
  dueDate: string;
  /** What the sale's approved returns reduced of its credit (see `creditReductionOf`). */
  creditReduction: string;
  /** What the active collections already applied to it. */
  allocated?: string;
}

export type CustomerCreditBalance = CustomerReceivable;

/** What one credit sale still owes: its credit less its reductions and collections, never below zero, and zero once cancelled. */
export function creditSaleOwed(sale: Pick<CreditSaleFigures, 'status' | 'amount' | 'creditReduction' | 'allocated'>): Decimal {
  return openItemOwed({ status: sale.status, amount: sale.amount, creditReduction: sale.creditReduction, allocated: sale.allocated ?? '0.00' });
}

/** The balance, the overdue part and the next due date of a customer's credit sales. `today` is the La Paz day. */
export function creditBalance(customerId: string, sales: readonly CreditSaleFigures[], today: string): CustomerCreditBalance {
  return customerReceivable(
    customerId,
    sales.map((sale, index) => ({
      id: String(index),
      kind: 'SALE' as const,
      documentNumber: '',
      date: sale.dueDate,
      dueDate: sale.dueDate,
      status: sale.status,
      amount: sale.amount,
      creditReduction: sale.creditReduction,
      allocated: sale.allocated ?? '0.00',
    })),
    today,
  );
}
