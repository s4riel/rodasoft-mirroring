/**
 * The monthly accounting close (HU-CON-06). A month closes in order and only when its books are complete: the checklist below says what
 * keeps it open (`BLOCKER`) and what only deserves a look (`WARNING`). Every item is pure: the service reads the facts, this file judges them.
 */
import type { BanksReconciledFacts } from './bank-reconciliation';
import type { DepreciationCloseFacts } from './fixed-assets';
import type { Permission } from './permissions';
import { type AccountingPeriodStatus, accountingPeriodMachine, type FiscalYearStatus } from './state-machine';
import { validateReopenReason, type VatPeriodReopenError } from './vat-period';

export type MonthCloseItemKey =
  | 'MONTH_ENDED'
  | 'PREVIOUS_CLOSED'
  | 'NO_WAITING_EVENTS'
  | 'NO_DRAFTS'
  | 'VAT_PERIOD_CLOSED'
  | 'BANKS_RECONCILED'
  | 'DEPRECIATION_POSTED'
  | 'PAYROLL_POSTED';

export type MonthCloseItemState = 'OK' | 'BLOCKER' | 'WARNING' | 'NOT_APPLICABLE';

/** Where the item's link leads; the ERP turns it into a route. */
export type MonthCloseLinkTarget = 'PENDING_POSTINGS' | 'JOURNAL_DRAFTS' | 'VAT_PERIODS' | 'BANKS' | 'FIXED_ASSETS';

export interface MonthCloseItemMeta {
  key: MonthCloseItemKey;
  label: string;
  help: string;
  linkTarget: MonthCloseLinkTarget | null;
}

/** The items in screen order, with their Spanish texts. D plugged the banks one and H the depreciation one; I plugs the payroll one. */
export const MONTH_CLOSE_ITEMS: readonly MonthCloseItemMeta[] = [
  { key: 'MONTH_ENDED', label: 'Mes terminado', help: 'El mes ya pasó: no se puede cerrar un mes en curso.', linkTarget: null },
  { key: 'PREVIOUS_CLOSED', label: 'Mes anterior cerrado', help: 'Los meses se cierran en orden.', linkTarget: null },
  { key: 'NO_WAITING_EVENTS', label: 'Sin eventos en espera', help: 'Los eventos en espera del mes dejarían los libros incompletos.', linkTarget: 'PENDING_POSTINGS' },
  { key: 'NO_DRAFTS', label: 'Sin borradores', help: 'Un borrador no está en los libros y ya no podrá contabilizarse en este mes una vez cerrado.', linkTarget: 'JOURNAL_DRAFTS' },
  { key: 'VAT_PERIOD_CLOSED', label: 'Período IVA cerrado', help: 'El período IVA del mes debe estar cerrado antes del cierre contable.', linkTarget: 'VAT_PERIODS' },
  { key: 'BANKS_RECONCILED', label: 'Bancos conciliados', help: 'Cada cuenta bancaria con conciliación iniciada debe tener el mes conciliado.', linkTarget: 'BANKS' },
  { key: 'DEPRECIATION_POSTED', label: 'Depreciación del mes', help: 'Cada mes con activos por depreciar necesita su corrida de depreciación contabilizada.', linkTarget: 'FIXED_ASSETS' },
  { key: 'PAYROLL_POSTED', label: 'Planilla contabilizada', help: 'Disponible con el módulo de Planillas.', linkTarget: null },
];

export interface MonthCloseItem {
  key: MonthCloseItemKey;
  label: string;
  help: string;
  state: MonthCloseItemState;
  /** What is left to do ("3 eventos en espera"); null when there is nothing to say. */
  detail: string | null;
  /** How many records keep the item from being OK. */
  count: number;
  linkTarget: MonthCloseLinkTarget | null;
}

/** What the service reads about a month. */
export interface MonthCloseFacts {
  period: string;
  status: AccountingPeriodStatus;
  /** Last day of the month, `YYYY-MM-DD`. */
  endDate: string;
  /** The previous accounting period; null when there is none. */
  previous: { status: AccountingPeriodStatus; endDate: string } | null;
  /** `accounting.startDate`: months that end before it are not closed one by one. */
  startDate: string | null;
  waitingCount: number;
  draftCount: number;
  /** Status of the VAT period of the month; null when the period has no row yet. */
  vatStatus: 'OPEN' | 'CLOSED' | 'FILED' | null;
  /** Valid invoices and purchases of the month. */
  vatDocumentCount: number;
  /** Bank accounts that started reconciling and how many have the month closed; omitted: the banks module is not read. */
  banks?: BanksReconciledFacts | null;
  /** Assets with something to depreciate in the month and whether its run is posted; omitted: the assets module is not read. */
  depreciation?: DepreciationCloseFacts | null;
}

export interface MonthCloseSettings {
  closeRequiresVatPeriod: boolean;
  /** `accounting.closeRequiresBankReconciliation`: an unreconciled bank account blocks the close instead of only warning. */
  closeRequiresBankReconciliation?: boolean;
  /** `accounting.closeRequiresDepreciation`: a month without its depreciation run blocks the close instead of only warning. */
  closeRequiresDepreciation?: boolean;
}

export interface MonthCloseChecklist {
  items: MonthCloseItem[];
  blockers: MonthCloseItemKey[];
  warnings: MonthCloseItemKey[];
  canClose: boolean;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The checklist of a month. `today` is the La Paz day `YYYY-MM-DD`. */
export function monthCloseChecklist(facts: MonthCloseFacts, settings: MonthCloseSettings, today: string): MonthCloseChecklist {
  const judge = (key: MonthCloseItemKey): Pick<MonthCloseItem, 'state' | 'detail' | 'count'> => {
    switch (key) {
      case 'MONTH_ENDED':
        return today > facts.endDate ? { state: 'OK', detail: null, count: 0 } : { state: 'BLOCKER', detail: 'El mes aún no termina', count: 0 };
      case 'PREVIOUS_CLOSED': {
        const previous = facts.previous;
        const skipped = previous === null || (facts.startDate !== null && previous.endDate < facts.startDate);
        if (skipped || previous?.status === 'CLOSED') return { state: 'OK', detail: null, count: 0 };
        return { state: 'BLOCKER', detail: 'El mes anterior sigue abierto', count: 1 };
      }
      case 'NO_WAITING_EVENTS':
        return facts.waitingCount === 0
          ? { state: 'OK', detail: null, count: 0 }
          : { state: 'BLOCKER', detail: plural(facts.waitingCount, 'evento en espera', 'eventos en espera'), count: facts.waitingCount };
      case 'NO_DRAFTS':
        return facts.draftCount === 0
          ? { state: 'OK', detail: null, count: 0 }
          : { state: 'WARNING', detail: plural(facts.draftCount, 'borrador', 'borradores'), count: facts.draftCount };
      case 'VAT_PERIOD_CLOSED': {
        if (facts.vatStatus === 'CLOSED' || facts.vatStatus === 'FILED' || facts.vatDocumentCount === 0) return { state: 'OK', detail: null, count: 0 };
        return { state: settings.closeRequiresVatPeriod ? 'BLOCKER' : 'WARNING', detail: 'El período IVA sigue abierto', count: 1 };
      }
      case 'BANKS_RECONCILED': {
        const banks = facts.banks;
        if (!banks || banks.started === 0) return { state: 'NOT_APPLICABLE', detail: null, count: 0 };
        const missing = banks.started - banks.reconciled;
        if (missing <= 0) return { state: 'OK', detail: null, count: 0 };
        return { state: settings.closeRequiresBankReconciliation ? 'BLOCKER' : 'WARNING', detail: plural(missing, 'cuenta sin conciliar', 'cuentas sin conciliar'), count: missing };
      }
      case 'DEPRECIATION_POSTED': {
        const depreciation = facts.depreciation;
        if (!depreciation || depreciation.depreciableAssets === 0) return { state: 'NOT_APPLICABLE', detail: null, count: 0 };
        if (depreciation.posted) return { state: 'OK', detail: null, count: 0 };
        return { state: settings.closeRequiresDepreciation ? 'BLOCKER' : 'WARNING', detail: plural(depreciation.depreciableAssets, 'activo sin depreciar', 'activos sin depreciar'), count: depreciation.depreciableAssets };
      }
      default:
        return { state: 'NOT_APPLICABLE', detail: null, count: 0 };
    }
  };
  const items = MONTH_CLOSE_ITEMS.map((meta): MonthCloseItem => ({ ...meta, ...judge(meta.key) }));
  const blockers = items.filter((item) => item.state === 'BLOCKER').map((item) => item.key);
  const warnings = items.filter((item) => item.state === 'WARNING').map((item) => item.key);
  return { items, blockers, warnings, canClose: facts.status === 'OPEN' && blockers.length === 0 };
}

export type ReopenPeriodError = 'NOT_CLOSED' | 'NEXT_PERIOD_CLOSED' | 'FISCAL_YEAR_CLOSED';

/** Why a closed month cannot reopen: months reopen in reverse order and never inside a closed fiscal year. `null` when it can. */
export function canReopenPeriod(status: AccountingPeriodStatus, nextStatus: AccountingPeriodStatus | null, fiscalYearStatus: FiscalYearStatus): ReopenPeriodError | null {
  if (!accountingPeriodMachine.can(status, 'reopen')) return 'NOT_CLOSED';
  if (fiscalYearStatus === 'CLOSED') return 'FISCAL_YEAR_CLOSED';
  if (nextStatus === 'CLOSED') return 'NEXT_PERIOD_CLOSED';
  return null;
}

/** The reason to reopen follows the VAT period rule: 10 to 500 characters once trimmed. */
export function validateCloseReason(reason: unknown): VatPeriodReopenError[] {
  return validateReopenReason(reason);
}

export type AccountingPeriodAction = 'CLOSE' | 'REOPEN';

/** The actions a month in `status` offers to a user holding `permissions`. Whether it can close now is the checklist's call. */
export function accountingPeriodActions(status: AccountingPeriodStatus, permissions: Iterable<string>): AccountingPeriodAction[] {
  const granted = new Set<string>(permissions);
  if (!granted.has('accounting.closings.manage' satisfies Permission)) return [];
  const actions: AccountingPeriodAction[] = [];
  if (accountingPeriodMachine.can(status, 'close')) actions.push('CLOSE');
  if (accountingPeriodMachine.can(status, 'reopen')) actions.push('REOPEN');
  return actions;
}

// ── Contracts ──

export interface MonthCloseRow {
  period: string;
  status: AccountingPeriodStatus;
  closedAt: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
  /** Open months: what keeps them from closing. */
  blockerCount: number;
  warningCount: number;
  /** Closed months: events parked as `ACCOUNTING_PERIOD_CLOSED` that wait for it to reopen. */
  waitingCount: number;
  updatedAt: string;
  actions: AccountingPeriodAction[];
}

export interface MonthCloseListResponse {
  fiscalYearId: string;
  year: number;
  fiscalYearStatus: FiscalYearStatus;
  items: MonthCloseRow[];
}

export interface MonthCloseDetail extends MonthCloseRow {
  checklist: MonthCloseChecklist;
}

export interface CloseRequest {
  expectedUpdatedAt: string;
}

export interface ReopenRequest {
  reason: string;
  expectedUpdatedAt: string;
}
