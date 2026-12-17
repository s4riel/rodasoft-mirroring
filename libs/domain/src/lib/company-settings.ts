import { DEFAULT_ACCOUNT_CODE_MASK, isValidCodeMask } from './accounting-chart';
import { isValidFiscalYearEnd } from './fiscal-year';
import { isTaxHolidayText } from './taxes';
import { ROUNDING_MODES, type RoundingMode } from './sales-pricing';

/** How the POS sales reach the books (decision #66): one entry per document or one summary per day and branch. */
export const POS_POSTING_MODES = ['PER_DOCUMENT', 'DAILY_SUMMARY'] as const;
export type PosPostingMode = (typeof POS_POSTING_MODES)[number];

/** Only one entry per document is built so far; the daily summary stays in the list for a later story (HU-CON-02). */
export const SUPPORTED_POS_POSTING_MODES: readonly PosPostingMode[] = ['PER_DOCUMENT'];

/** Checks a value a person wants to store for a setting; `null` when it is acceptable. */
export function validateSettingValue(key: CompanySettingKey, value: unknown): 'POSTING_MODE_NOT_SUPPORTED' | 'SETTING_INVALID' | null {
  if (key === 'accounting.posPostingMode') {
    if (!(POS_POSTING_MODES as readonly unknown[]).includes(value)) return 'SETTING_INVALID';
    return (SUPPORTED_POS_POSTING_MODES as readonly unknown[]).includes(value) ? null : 'POSTING_MODE_NOT_SUPPORTED';
  }
  if (key === 'accounting.taxHolidays') return typeof value === 'string' && isTaxHolidayText(value) ? null : 'SETTING_INVALID';
  return null;
}

/** How the customer's NIT is checked before invoicing: its format only, or also online with the SIN (HU-FAC). */
export const NIT_VERIFICATION_MODES = ['FORMAT', 'SIAT'] as const;
export type NitVerificationMode = (typeof NIT_VERIFICATION_MODES)[number];

/** Paper of the sale receipt (decision #9): the 80 mm ticket roll or a letter-size page. */
export const RECEIPT_FORMATS = ['TICKET_80MM', 'LETTER'] as const;
export type ReceiptFormat = (typeof RECEIPT_FORMATS)[number];

/** Which SIAT adapter issues the invoices: the built-in simulator, or the real SOAP one (HU-FAC-22…26; refused until it exists). */
export const SIAT_GATEWAYS = ['SIMULATED', 'SOAP'] as const;
export type SiatGatewayKind = (typeof SIAT_GATEWAYS)[number];

/** Whether the simulated SIAT answers or not: the demo and test switch of the no-contingency flow (HU-FAC-01…10). */
export const SIMULATOR_MODES = ['ONLINE', 'OFFLINE'] as const;
export type SimulatorMode = (typeof SIMULATOR_MODES)[number];

/** Layout of the VAT books (HU-FAC-18): the SIN's "Libro de Compras y Ventas" columns. */
export const VAT_BOOK_FORMATS = ['SIN_LCV'] as const;
export type VatBookFormat = (typeof VAT_BOOK_FORMATS)[number];

/** File formats a VAT book can be exported to (HU-FAC-20). */
export const VAT_BOOK_EXPORT_FORMATS = ['XLSX', 'CSV'] as const;
export type VatBookExportFormat = (typeof VAT_BOOK_EXPORT_FORMATS)[number];

/** What the expenses of an import are split by (decision #55, HU-COM-04, 17): FOB value, weight or quantity. */
export const APPORTIONMENT_BASES = ['FOB_VALUE', 'WEIGHT', 'QUANTITY'] as const;
export type ApportionmentBasis = (typeof APPORTIONMENT_BASES)[number];

/** To which products of an import file the expenses go: all of them, or only the ones already received. */
export const APPORTIONMENT_SCOPES = ['ALL_PRODUCTS', 'RECEIVED_ONLY'] as const;
export type ApportionmentScope = (typeof APPORTIONMENT_SCOPES)[number];

/** Whether a seller sees every customer and opportunity or only their own (decision #62, HU-CRM-01). */
export const CRM_VISIBILITIES = ['ALL', 'OWN'] as const;
export type CrmVisibility = (typeof CRM_VISIBILITIES)[number];

/** Channels of the activity reminder (decision #65, HU-CRM-10): in the ERP, and by e-mail through the outbox when `EMAIL` is on. */
export const CRM_REMINDER_CHANNELS = ['IN_APP', 'EMAIL'] as const;
export type CrmReminderChannel = (typeof CRM_REMINDER_CHANNELS)[number];

/** Open stages of the opportunity board and the probability each one carries (decision #61, HU-CRM-02, 09). */
export type CrmOpenStage = 'PROSPECT' | 'QUOTED' | 'NEGOTIATION';

/**
 * Per-company settings (HU-INV-06). Each key is typed here with its default, so code always has a value even when
 * the company has no `company_settings` row. Defaults follow the open client decisions (#32, #37): a missing
 * threshold means the approval is never asked for. Transfers have no approval step, so no threshold.
 */
export interface CompanySettings {
  /** Prefix of the internal SKU (decision #32). */
  'inventory.skuPrefix': string;
  /** Whether a movement may leave a warehouse below zero (design-notes rule 2). */
  'inventory.allowNegativeStock': boolean;
  /** Most rows an Excel product import accepts (HU-INV-10). */
  'inventory.import.maxRows': number;
  /** Whether the import creates the brands it does not find (decision #33). Not supported yet: `true` is refused. */
  'inventory.import.createMissingBrands': boolean;
  /** Whether an equivalence link must be approved before it counts (decision #34). Off: it is saved approved, with audit. */
  'inventory.equivalences.requireApproval': boolean;
  /** Most distinct products one transfer may carry (HU-INV-18). */
  'transfers.maxLines': number;
  /** Adjustments above this value need approval (decision #37). Null = no limit. */
  'adjustments.approvalThresholdValue': string | null;
  /** Rounding of the sale total (decision #54). */
  'sales.roundingMode': RoundingMode;
  /** Whether a sale may be paid with more than one method (decision #7). */
  'sales.allowMixedPayment': boolean;
  /** Days a quote stays valid (decision #12). */
  'sales.quoteValidityDays': number;
  /** Whether an order may be dispatched and invoiced in parts (decision #14). */
  'sales.allowPartialDispatch': boolean;
  /** Days after a sale in which it can still be cancelled (decision #10). Null = no limit. */
  'sales.cancellationWindowDays': number | null;
  /** Cash expenses above this value need approval (decision #16). Null = never asks. */
  'sales.cashExpenseApprovalLimit': string | null;
  /** A cash difference beyond this amount (either way) needs Accounting review (decision #17, HU-VEN-23). `"0.00"`: any difference does. */
  'sales.cashDifferenceTolerance': string;
  /** Returns above this value need approval (decision #15, HU-VEN-21). Null = never asks. */
  'sales.returnApprovalLimit': string | null;
  /** Days after a sale in which it can still be returned (decision #15). Null = no limit. */
  'sales.returnWindowDays': number | null;
  /** How the NIT is verified before invoicing (HU-VEN-05). `SIAT` waits for the invoicing epic; until then only the format is checked. */
  'sales.nitVerification': NitVerificationMode;
  /** Paper the sale receipt prints on (decision #9, HU-VEN-11). */
  'sales.receiptFormat': ReceiptFormat;
  /** Seconds a QR payment waits for the customer before the server cancels it (decision #6, HU-VEN-08). */
  'sales.qrConfirmTimeoutSeconds': number;
  /** Whether the POS offers card payments (decision #8, HU-VEN-10): off for a company without a terminal. */
  'sales.cardPaymentEnabled': boolean;
  /** Whether a bulk price update needs approval before it applies (decision #19, HU-VEN-27). On: applying is refused until the approval flow exists. */
  'sales.bulkPriceRequiresApproval': boolean;
  /** Payment terms (days) the POS offers for a credit sale, besides "other" (decision #53, HU-VEN-34). */
  'sales.creditTermDays': number[];
  /** Whether the POS refuses a credit sale to a customer with an overdue balance (HU-CRM-05). */
  'sales.blockCreditWhenOverdue': boolean;
  /** Whether a seller sees every customer and opportunity or only the ones assigned to them (decision #62). */
  'crm.visibility': CrmVisibility;
  /** Open stages shown on the opportunity board, in order (decision #61); `WON` and `LOST` always show. */
  'crm.opportunityStages': CrmOpenStage[];
  /** Win probability in percent that each open stage carries (decision #61, HU-CRM-09). */
  'crm.stageProbabilities': Record<CrmOpenStage, number>;
  /** How an activity reminder reaches the seller (decision #65, HU-CRM-10). */
  'crm.reminderChannels': CrmReminderChannel[];
  /** A quote above this total (Bs) suggests creating an opportunity (HU-CRM-09). */
  'crm.opportunitySuggestThreshold': string;
  /** Whether completing a sale makes a first attempt to issue its invoice (HU-FAC-01). Off: invoices are issued by hand. */
  'invoicing.autoIssueOnSale': boolean;
  /** Minutes between two checks of the SIAT connection (HU-FAC-01). */
  'invoicing.statusCheckMinutes': number;
  /** Minutes after which an invoice stuck in `SENDING` may be issued again (HU-FAC-01). */
  'invoicing.sendingTimeoutMinutes': number;
  /** Whether an invoice may be issued with an unverified NIT after an approval (decision #21, HU-FAC-08). */
  'invoicing.allowNitException': boolean;
  /** The SIAT adapter in use. `SOAP` is refused until the real adapter exists. */
  'invoicing.siatGateway': SiatGatewayKind;
  /** Demo and test switch of the simulated SIAT. */
  'invoicing.simulatorMode': SimulatorMode;
  /** Whether a credit note may be issued without a return, to adjust a price (HU-FAC-12). Off: notes are born from returns only. */
  'invoicing.allowPriceAdjustmentNotes': boolean;
  /** Hours before a CUIS or CUFD expires in which the system status warns about it (HU-FAC-13). */
  'invoicing.cufdWarnHours': number;
  /** Layout of the VAT books (HU-FAC-18). */
  'invoicing.vatBookFormat': VatBookFormat;
  /** File formats offered when exporting a VAT book (HU-FAC-20). */
  'invoicing.vatBookExportFormats': VatBookExportFormat[];
  /** Days before the digital signature or the SIAT token expires in which the ERP warns about it (HU-FAC-23). */
  'invoicing.signatureWarnDays': number;
  /** Whether an invoice with a product without SIN code waits (`PRODUCT_NOT_HOMOLOGATED`) instead of using the default code (HU-FAC-26). */
  'invoicing.requireHomologation': boolean;
  /** SIN document sectors the company invoices (decision #31): 1 = purchase-sale, 24 = credit and debit note. */
  'invoicing.documentSectors': number[];
  /** A purchase order whose total in Bs is below this skips approval (decision #56, HU-COM-02). Null = every order needs approval. */
  'purchasing.approvalThreshold': string | null;
  /** Bs per USD that a USD purchase order stores when it is saved (decision #58, HU-COM-02); scale 4. */
  'purchasing.usdExchangeRate': string;
  /** A domestic receipt recomputes the weighted average `Product.cost` from the cost of the order (HU-COM-03). */
  'purchasing.updateCostOnReceipt': boolean;
  /** How the expenses of an import are split between its products (decision #55, HU-COM-04, 17); editable per file. */
  'purchasing.apportionmentBasis': ApportionmentBasis;
  /** To which products of the file the expenses are apportioned (decision #55); editable per file. */
  'purchasing.apportionmentScope': ApportionmentScope;
  /** Can a payment cover part of an invoice and several invoices at once? (decision #59, HU-COM-06). */
  'purchasing.allowPartialPayments': boolean;
  /** Days before the due date that make a document "Por vencer" (decision #60, HU-COM-20). */
  'purchasing.dueSoonDays': number;
  /** `MM-DD` on which the fiscal year ends (HU-CON-08). */
  'accounting.fiscalYearEnd': string;
  /** Digits per level of an account code, dot separated (HU-CON-01): `[1, 1, 1, 2, 3]` → `1.1.1.01.001`. */
  'accounting.accountCodeMask': number[];
  /** One entry per POS document or one summary per day and branch (decision #66, read by the posting worker). */
  'accounting.posPostingMode': PosPostingMode;
  /** Whether closing a month needs its VAT period closed (decision #69); off: only a warning. */
  'accounting.closeRequiresVatPeriod': boolean;
  /** A manual entry above this total (Bs) needs approval (decision #72). Null = no approval. */
  'accounting.manualEntryApprovalThreshold': string | null;
  /** First day the books cover: set when the opening entry is posted; documents dated before it are never posted automatically (HU-CON-02, 13). `YYYY-MM-DD` or null. */
  'accounting.startDate': string | null;
  /** IT (Impuesto a las Transacciones) in percent of the invoiced total (HU-CON-02); to confirm with the accountant. */
  'accounting.itRate': string;
  /** Access requests (people who signed in with Google and wait for approval) the company keeps at once; more are refused (HU-BC-14). */
  'auth.pendingRequestsMax': number;
  /** Failed password sign-in attempts of one e-mail that lock it (HU-BC-13). */
  'auth.lockout.maxAttempts': number;
  /** Minutes a locked e-mail waits before it may try again (HU-BC-13). */
  'auth.lockout.minutes': number;
  /** A collection may pay only part of an open item (HU-CON-03). */
  'accounting.receivables.allowPartial': boolean;
  /** ITF rate in percent over the USD movements of a bank account (HU-CON-16); to confirm with the accountant. */
  'accounting.itfRate': string;
  /** Days around a statement line's date within which a book line is suggested as its match (HU-CON-04). */
  'accounting.banks.matchDays': number;
  /** Whether closing a month needs its bank reconciliations closed (HU-CON-06); off: only a warning. */
  'accounting.closeRequiresBankReconciliation': boolean;
  /** Whether closing a month needs its depreciation run posted (HU-CON-29); off: only a warning. */
  'accounting.closeRequiresDepreciation': boolean;
  /** Subject of the e-mail that carries the customer statement (HU-CON-14). */
  'accounting.statement.emailSubject': string;
  /** Whether the year-end close restates non-monetary items by UFV (decision #75). Suspended by CTNAC 03/2020. */
  'accounting.inflationAdjustment': boolean;
  /** IUE rate in percent of the taxable result (HU-CON-26); to confirm with the accountant. */
  'accounting.iueRate': string;
  /** Withholding rates in percent for a purchase without invoice (HU-CON-27): goods pay IUE + IT, services pay IUE + IT; to confirm with the accountant. */
  'accounting.withholdingGoodsIueRate': string;
  'accounting.withholdingGoodsItRate': string;
  'accounting.withholdingServicesIueRate': string;
  'accounting.withholdingServicesItRate': string;
  /** Days before a tax due date in which the reminder is e-mailed (HU-CON-24). */
  'accounting.taxReminderDays': number;
  /** From this total (Bs) a purchase or a cash expense should go through the bank (HU-CON-28, Ley 843 Bancarización). */
  'accounting.bankingThreshold': string;
  /** Days that roll a tax due date to the next business day, `YYYY-MM-DD` separated by commas (HU-CON-24). */
  'accounting.taxHolidays': string;
  /** VAT credit the company carries into its first F-200 (HU-CON-25). */
  'accounting.vatCarriedCreditStart': string;
  /** Name of the legal representative printed in the signature block of the statements and books (HU-CON-19, 22). */
  'accounting.signatures.legalRepName': string;
  /** Identity card of the legal representative. */
  'accounting.signatures.legalRepId': string;
  /** Name of the accountant who signs the statements. */
  'accounting.signatures.accountantName': string;
  /** Professional registration (matrícula) of the accountant. */
  'accounting.signatures.accountantRegistration': string;
}

export type CompanySettingKey = keyof CompanySettings;

export const COMPANY_SETTING_DEFAULTS: Readonly<CompanySettings> = {
  'inventory.skuPrefix': 'RL-',
  'inventory.allowNegativeStock': false,
  'inventory.import.maxRows': 2000,
  'inventory.import.createMissingBrands': false,
  'inventory.equivalences.requireApproval': false,
  'transfers.maxLines': 500,
  'adjustments.approvalThresholdValue': null,
  'sales.roundingMode': 'NONE',
  'sales.allowMixedPayment': true,
  'sales.quoteValidityDays': 7,
  'sales.allowPartialDispatch': true,
  'sales.cancellationWindowDays': null,
  'sales.cashExpenseApprovalLimit': null,
  'sales.cashDifferenceTolerance': '0.00',
  'sales.returnApprovalLimit': null,
  'sales.returnWindowDays': null,
  'sales.nitVerification': 'FORMAT',
  'sales.receiptFormat': 'TICKET_80MM',
  'sales.qrConfirmTimeoutSeconds': 300,
  'sales.cardPaymentEnabled': true,
  'sales.bulkPriceRequiresApproval': false,
  'sales.creditTermDays': [5, 15, 30],
  'sales.blockCreditWhenOverdue': true,
  'crm.visibility': 'ALL',
  'crm.opportunityStages': ['PROSPECT', 'QUOTED', 'NEGOTIATION'],
  'crm.stageProbabilities': { PROSPECT: 10, QUOTED: 30, NEGOTIATION: 60 },
  'crm.reminderChannels': ['IN_APP'],
  'crm.opportunitySuggestThreshold': '1500',
  'invoicing.autoIssueOnSale': true,
  'invoicing.statusCheckMinutes': 2,
  'invoicing.sendingTimeoutMinutes': 5,
  'invoicing.allowNitException': true,
  'invoicing.siatGateway': 'SIMULATED',
  'invoicing.simulatorMode': 'ONLINE',
  'invoicing.allowPriceAdjustmentNotes': false,
  'invoicing.cufdWarnHours': 6,
  'invoicing.vatBookFormat': 'SIN_LCV',
  'invoicing.vatBookExportFormats': ['XLSX', 'CSV'],
  'invoicing.signatureWarnDays': 30,
  'invoicing.requireHomologation': false,
  'invoicing.documentSectors': [1, 24],
  'purchasing.approvalThreshold': null,
  'purchasing.usdExchangeRate': '6.96',
  'purchasing.updateCostOnReceipt': true,
  'purchasing.apportionmentBasis': 'FOB_VALUE',
  'purchasing.apportionmentScope': 'ALL_PRODUCTS',
  'purchasing.allowPartialPayments': true,
  'purchasing.dueSoonDays': 7,
  'accounting.fiscalYearEnd': '12-31',
  'accounting.accountCodeMask': [...DEFAULT_ACCOUNT_CODE_MASK],
  'accounting.posPostingMode': 'PER_DOCUMENT',
  'accounting.closeRequiresVatPeriod': false,
  'accounting.manualEntryApprovalThreshold': null,
  'accounting.inflationAdjustment': false,
  'accounting.startDate': null,
  'accounting.itRate': '3',
  'auth.pendingRequestsMax': 50,
  'auth.lockout.maxAttempts': 5,
  'auth.lockout.minutes': 15,
  'accounting.receivables.allowPartial': true,
  'accounting.statement.emailSubject': 'Estado de cuenta',
  'accounting.itfRate': '0.30',
  'accounting.banks.matchDays': 3,
  'accounting.closeRequiresBankReconciliation': false,
  'accounting.signatures.legalRepName': '',
  'accounting.signatures.legalRepId': '',
  'accounting.signatures.accountantName': '',
  'accounting.signatures.accountantRegistration': '',
  'accounting.closeRequiresDepreciation': false,
  'accounting.iueRate': '25',
  'accounting.withholdingGoodsIueRate': '5',
  'accounting.withholdingGoodsItRate': '3',
  'accounting.withholdingServicesIueRate': '12.5',
  'accounting.withholdingServicesItRate': '3',
  'accounting.taxReminderDays': 3,
  'accounting.bankingThreshold': '50000',
  'accounting.taxHolidays': '',
  'accounting.vatCarriedCreditStart': '0',
};

/** Money thresholds are decimal strings, never JSON numbers (CLAUDE.md: money is never `number`). */
const MONEY_SETTING_KEYS: ReadonlySet<CompanySettingKey> = new Set<CompanySettingKey>([
  'adjustments.approvalThresholdValue',
  'sales.cashExpenseApprovalLimit',
  'sales.cashDifferenceTolerance',
  'sales.returnApprovalLimit',
  'purchasing.approvalThreshold',
  'purchasing.usdExchangeRate',
  'crm.opportunitySuggestThreshold',
  'accounting.manualEntryApprovalThreshold',
  'accounting.itRate',
  'accounting.itfRate',
  'accounting.iueRate',
  'accounting.withholdingGoodsIueRate',
  'accounting.withholdingGoodsItRate',
  'accounting.withholdingServicesIueRate',
  'accounting.withholdingServicesItRate',
  'accounting.bankingThreshold',
  'accounting.vatCarriedCreditStart',
]);

/** Settings whose value is one of a closed list. */
const ENUM_SETTING_VALUES: Partial<Record<CompanySettingKey, readonly string[]>> = {
  'sales.roundingMode': ROUNDING_MODES,
  'sales.nitVerification': NIT_VERIFICATION_MODES,
  'sales.receiptFormat': RECEIPT_FORMATS,
  'invoicing.siatGateway': SIAT_GATEWAYS,
  'invoicing.simulatorMode': SIMULATOR_MODES,
  'invoicing.vatBookFormat': VAT_BOOK_FORMATS,
  'purchasing.apportionmentBasis': APPORTIONMENT_BASES,
  'purchasing.apportionmentScope': APPORTIONMENT_SCOPES,
  'crm.visibility': CRM_VISIBILITIES,
  'accounting.posPostingMode': POS_POSTING_MODES,
};

/** Settings that are a list of values from a closed list: kept without repeats, in the order of the closed list. */
const ENUM_LIST_SETTING_VALUES: Partial<Record<CompanySettingKey, readonly string[]>> = {
  'invoicing.vatBookExportFormats': VAT_BOOK_EXPORT_FORMATS,
  'crm.reminderChannels': CRM_REMINDER_CHANNELS,
  'crm.opportunityStages': ['PROSPECT', 'QUOTED', 'NEGOTIATION'],
};

/** Settings that are a positive whole number or null (null = no limit); their default is null, so the type is not inferable from it. */
const NULLABLE_INTEGER_SETTING_KEYS: ReadonlySet<CompanySettingKey> = new Set<CompanySettingKey>(['sales.cancellationWindowDays', 'sales.returnWindowDays']);

const isPositiveInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

/** Settings are read from the database as JSON; a value that does not match its type falls back to the default. */
export function settingOrDefault<K extends CompanySettingKey>(key: K, stored: unknown): CompanySettings[K] {
  const fallback = COMPANY_SETTING_DEFAULTS[key];
  if (stored === undefined || stored === null) return fallback;
  if (MONEY_SETTING_KEYS.has(key)) return (typeof stored === 'string' ? stored : fallback) as CompanySettings[K];
  if (key === 'accounting.startDate') return (typeof stored === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(stored) ? stored : fallback) as CompanySettings[K];
  if (key === 'accounting.fiscalYearEnd') return (isValidFiscalYearEnd(stored) ? stored : fallback) as CompanySettings[K];
  if (key === 'accounting.accountCodeMask') return (isValidCodeMask(stored) ? [...stored] : [...DEFAULT_ACCOUNT_CODE_MASK]) as CompanySettings[K];
  if (key === 'crm.stageProbabilities') return normalizeStageProbabilities(stored) as CompanySettings[K];
  const allowed = ENUM_SETTING_VALUES[key];
  if (allowed) return (typeof stored === 'string' && allowed.includes(stored) ? stored : fallback) as CompanySettings[K];
  if (NULLABLE_INTEGER_SETTING_KEYS.has(key)) return (isPositiveInteger(stored) ? stored : fallback) as CompanySettings[K];
  const listValues = ENUM_LIST_SETTING_VALUES[key];
  if (listValues) {
    const valid = Array.isArray(stored) && stored.length > 0 && stored.every((value) => typeof value === 'string' && listValues.includes(value));
    return (valid ? listValues.filter((value) => (stored as string[]).includes(value)) : fallback) as CompanySettings[K];
  }
  if (Array.isArray(fallback)) {
    // a list of positive whole numbers, without repeats and in ascending order; anything else falls back to the default
    const valid = Array.isArray(stored) && stored.length > 0 && stored.every(isPositiveInteger);
    return (valid ? [...new Set(stored as number[])].sort((a, b) => a - b) : fallback) as CompanySettings[K];
  }
  if (typeof fallback === 'boolean') return (typeof stored === 'boolean' ? stored : fallback) as CompanySettings[K];
  if (typeof fallback === 'number') return (isPositiveInteger(stored) ? stored : fallback) as CompanySettings[K];
  if (typeof fallback === 'string') return (typeof stored === 'string' ? stored : fallback) as CompanySettings[K];
  if (typeof stored === 'number' || typeof stored === 'string') return stored as CompanySettings[K];
  return fallback;
}

/** A probability per open stage, each a whole number from 0 to 100; a stage that is missing or invalid keeps its default. */
function normalizeStageProbabilities(stored: unknown): CompanySettings['crm.stageProbabilities'] {
  const defaults = COMPANY_SETTING_DEFAULTS['crm.stageProbabilities'];
  if (typeof stored !== 'object' || stored === null) return { ...defaults };
  const source = stored as Record<string, unknown>;
  const pick = (stage: CrmOpenStage): number => {
    const value = source[stage];
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : defaults[stage];
  };
  return { PROSPECT: pick('PROSPECT'), QUOTED: pick('QUOTED'), NEGOTIATION: pick('NEGOTIATION') };
}
