/**
 * CRM rules (HU-CRM-01…12): numbering, the opportunity board, credit conditions, the follow-up week and segments. Pure, no I/O.
 * Dates are La Paz calendar days (`YYYY-MM-DD`) unless a name says it is an instant.
 */
import { CREDIT_MAX_TERM_DAYS } from './credit-sale';
import type { CrmOpenStage } from './company-settings';
import { Decimal } from './money';
import type { OpportunityEvent, OpportunityMachineStage } from './state-machine';
import { addDaysToDay } from './sales-documents';

// ── Numbering ──

/** Series of the CRM records: a row-locked counter per company (`document_sequences`), a printed prefix and the digits. */
export const CRM_DOCUMENT_SERIES = {
  /** `CL-001` */
  customer: { key: 'CUSTOMER', prefix: 'CL-', digits: 3 },
  /** `OP-0001` */
  opportunity: { key: 'OPPORTUNITY', prefix: 'OP-', digits: 4 },
  /** `SG-01` */
  segment: { key: 'SEGMENT', prefix: 'SG-', digits: 2 },
} as const;

export type CrmDocumentSeries = keyof typeof CRM_DOCUMENT_SERIES;

export function formatCrmNumber(series: CrmDocumentSeries, sequence: number): string {
  const { prefix, digits } = CRM_DOCUMENT_SERIES[series];
  return `${prefix}${String(sequence).padStart(digits, '0')}`;
}

// ── Opportunities ──

export const OPPORTUNITY_STAGES: readonly OpportunityMachineStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST'];
export const OPEN_OPPORTUNITY_STAGES: readonly CrmOpenStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION'];
export const CLOSED_OPPORTUNITY_STAGES: readonly OpportunityMachineStage[] = ['WON', 'LOST'];

export const OPPORTUNITY_LOST_REASONS = ['PRICE', 'DELIVERY_TIME', 'OTHER_BRAND', 'OTHER'] as const;
export type OpportunityLostReason = (typeof OPPORTUNITY_LOST_REASONS)[number];

export const OPPORTUNITY_LOST_COMMENT_MAX = 500;

export function isOpenStage(stage: OpportunityMachineStage): stage is CrmOpenStage {
  return stage === 'PROSPECT' || stage === 'QUOTED' || stage === 'NEGOTIATION';
}

/** The columns of the board: the open stages the company shows (in the order of the setting) and then `WON` and `LOST`. */
export function boardColumns(openStages: readonly CrmOpenStage[]): OpportunityMachineStage[] {
  const open = OPEN_OPPORTUNITY_STAGES.filter((stage) => openStages.includes(stage));
  return [...(open.length > 0 ? open : OPEN_OPPORTUNITY_STAGES), 'WON', 'LOST'];
}

/** The win probability (percent) an opportunity carries: the one of its open stage, 100 once won and 0 once lost. */
export function stageProbability(stage: OpportunityMachineStage, probabilities: Record<CrmOpenStage, number>): number {
  if (stage === 'WON') return 100;
  if (stage === 'LOST') return 0;
  return probabilities[stage];
}

/** The machine event that moves an opportunity to `target` from `from` (a closed one is reopened, an open one moves or closes). */
export function stageChangeEvent(from: OpportunityMachineStage, target: OpportunityMachineStage): OpportunityEvent {
  const closed = from === 'WON' || from === 'LOST';
  switch (target) {
    case 'PROSPECT':
      return closed ? 'reopenProspect' : 'toProspect';
    case 'QUOTED':
      return closed ? 'reopenQuoted' : 'toQuoted';
    case 'NEGOTIATION':
      return closed ? 'reopenNegotiation' : 'toNegotiation';
    case 'WON':
      return 'win';
    case 'LOST':
      return 'lose';
  }
}

export type OpportunityCloseError = 'LOST_REASON_REQUIRED' | 'LOST_COMMENT_TOO_LONG' | 'LOST_REASON_INVALID';

/** A lost opportunity needs a reason from the list; the comment is optional and short. A won one carries neither. */
export function validateOpportunityClose(
  stage: 'WON' | 'LOST',
  lostReason: string | null | undefined,
  lostComment: string | null | undefined,
): OpportunityCloseError | null {
  if (stage === 'WON') return null;
  if (!lostReason) return 'LOST_REASON_REQUIRED';
  if (!(OPPORTUNITY_LOST_REASONS as readonly string[]).includes(lostReason)) return 'LOST_REASON_INVALID';
  if ((lostComment ?? '').trim().length > OPPORTUNITY_LOST_COMMENT_MAX) return 'LOST_COMMENT_TOO_LONG';
  return null;
}

/** The stage a reopened opportunity goes back to: the last open stage it had, `NEGOTIATION` if it never had one. */
export function reopenTarget(lastOpenStage: OpportunityMachineStage | null | undefined): CrmOpenStage {
  return lastOpenStage && isOpenStage(lastOpenStage) ? lastOpenStage : 'NEGOTIATION';
}

/** A quote that carries an opportunity is created in `PROSPECT`; linking it moves the opportunity to `QUOTED` (HU-CRM-09). */
export function stageAfterQuoteLink(stage: OpportunityMachineStage): OpportunityMachineStage {
  return stage === 'PROSPECT' ? 'QUOTED' : stage;
}

// ── Credit conditions (HU-CRM-05) ──

export const CREDIT_MODES = ['CASH', 'DAYS', 'UNTIL'] as const;
export type CreditMode = (typeof CREDIT_MODES)[number];

/** The part of a customer that holds its credit conditions. */
export interface CustomerCreditTerms {
  creditEnabled: boolean;
  creditTermDays: number | null;
  /** `YYYY-MM-DD`: the day the credit ends ("Fecha personalizada"). */
  creditUntil: string | null;
}

export type CreditTermDescription = { kind: 'CASH' } | { kind: 'DAYS'; days: number } | { kind: 'UNTIL'; day: string };

/** The term as data: the list shows "Contado", "30 días" or "Hasta 30/11/2026". */
export function creditTermLabel(customer: CustomerCreditTerms): CreditTermDescription {
  if (!customer.creditEnabled) return { kind: 'CASH' };
  if (customer.creditUntil) return { kind: 'UNTIL', day: customer.creditUntil };
  if (customer.creditTermDays) return { kind: 'DAYS', days: customer.creditTermDays };
  return { kind: 'CASH' };
}

export type CreditStatus = 'CASH' | 'UP_TO_DATE' | 'OVERDUE';

/** "Contado" without credit; "Vencido" with an overdue balance; "Al día" otherwise. */
export function creditStatus(customer: Pick<CustomerCreditTerms, 'creditEnabled'>, overdueBalance: string): CreditStatus {
  if (!customer.creditEnabled) return 'CASH';
  return Decimal.of(overdueBalance).isZero() ? 'UP_TO_DATE' : 'OVERDUE';
}

export type ProposedTerm = { ok: true; days: number } | { ok: false; reason: 'CREDIT_EXPIRED' | 'CREDIT_NOT_ENABLED' };

/** The term the POS proposes: the days of the customer, or the days left until its limit date (an expired limit refuses credit). */
export function proposedTermDays(customer: CustomerCreditTerms, today: string): ProposedTerm {
  if (!customer.creditEnabled) return { ok: false, reason: 'CREDIT_NOT_ENABLED' };
  if (customer.creditUntil) {
    const left = daysBetweenDays(today, customer.creditUntil);
    if (left < 1) return { ok: false, reason: 'CREDIT_EXPIRED' };
    return { ok: true, days: Math.min(left, CREDIT_MAX_TERM_DAYS) };
  }
  if (customer.creditTermDays) return { ok: true, days: customer.creditTermDays };
  return { ok: false, reason: 'CREDIT_NOT_ENABLED' };
}

export interface CreditConditionsInput {
  mode: CreditMode;
  termDays?: number | null;
  until?: string | null;
  reason?: string | null;
}

export type CreditConditionsError = 'CREDIT_TERM_INVALID' | 'CREDIT_UNTIL_PAST' | 'CREDIT_REASON_REQUIRED';

export const CREDIT_REASON_MAX = 500;

/** The conditions as they are stored: `CASH` clears both, `DAYS` keeps the days, `UNTIL` keeps the date. Null error = valid. */
export function validateCreditConditions(
  input: CreditConditionsInput,
  today: string,
): { error: CreditConditionsError } | { error: null; creditEnabled: boolean; creditTermDays: number | null; creditUntil: string | null } {
  if (!input.reason || input.reason.trim().length === 0 || input.reason.length > CREDIT_REASON_MAX) return { error: 'CREDIT_REASON_REQUIRED' };
  if (input.mode === 'CASH') return { error: null, creditEnabled: false, creditTermDays: null, creditUntil: null };
  if (input.mode === 'DAYS') {
    const days = input.termDays;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > CREDIT_MAX_TERM_DAYS) return { error: 'CREDIT_TERM_INVALID' };
    return { error: null, creditEnabled: true, creditTermDays: days, creditUntil: null };
  }
  const until = input.until;
  if (!until || !isRealDay(until)) return { error: 'CREDIT_TERM_INVALID' };
  if (until <= today) return { error: 'CREDIT_UNTIL_PAST' };
  return { error: null, creditEnabled: true, creditTermDays: null, creditUntil: until };
}

// ── Days and weeks (La Paz) ──

const DAY_MS = 86_400_000;
/** La Paz is UTC-4 all year. */
const LA_PAZ_OFFSET_HOURS = 4;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A `YYYY-MM-DD` text that is a real calendar day (not 2026-02-31). */
export function isRealDay(day: string): boolean {
  if (!ISO_DAY.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetweenDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** The La Paz calendar day of an instant. */
export function laPazDayOf(instant: Date): string {
  return new Date(instant.getTime() - LA_PAZ_OFFSET_HOURS * 3_600_000).toISOString().slice(0, 10);
}

/** The instant a La Paz day starts at (00:00 La Paz = 04:00 UTC). */
export function laPazDayStart(day: string): Date {
  return new Date(`${day}T0${LA_PAZ_OFFSET_HOURS}:00:00.000Z`);
}

/** The instant of a La Paz day and time (`HH:mm`). */
export function laPazInstant(day: string, time: string): Date {
  return new Date(laPazDayStart(day).getTime() + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))) * 60_000);
}

export interface LaPazWeek {
  /** Monday, `YYYY-MM-DD`. */
  from: string;
  /** Sunday, `YYYY-MM-DD`. */
  to: string;
  days: string[];
  /** The week as instants: `[start, end)`. */
  start: Date;
  end: Date;
}

/** The Monday-to-Sunday week (La Paz) that holds `day`. */
export function laPazWeek(day: string): LaPazWeek {
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const from = addDaysToDay(day, -weekday);
  const days = Array.from({ length: 7 }, (_, index) => addDaysToDay(from, index));
  const to = days[6] as string;
  return { from, to, days, start: laPazDayStart(from), end: laPazDayStart(addDaysToDay(to, 1)) };
}

/** Whole La Paz days an activity is late: 0 when it is due today or later. */
export function activityDelayDays(scheduledAt: Date, now: Date): number {
  return Math.max(0, daysBetweenDays(laPazDayOf(scheduledAt), laPazDayOf(now)));
}

export type ActivityTiming = 'DONE' | 'OVERDUE' | 'TODAY' | 'UPCOMING';

/** Where an activity stands today: done, overdue (a day before today, or earlier today), today or later. */
export function activityTiming(activity: { scheduledAt: Date; completedAt: Date | null }, now: Date): ActivityTiming {
  if (activity.completedAt) return 'DONE';
  if (activity.scheduledAt.getTime() < now.getTime()) return laPazDayOf(activity.scheduledAt) === laPazDayOf(now) ? 'TODAY' : 'OVERDUE';
  return laPazDayOf(activity.scheduledAt) === laPazDayOf(now) ? 'TODAY' : 'UPCOMING';
}

// ── Activities ──

export const CRM_ACTIVITY_TYPES = ['CALL', 'VISIT', 'WHATSAPP', 'EMAIL'] as const;
export type CrmActivityType = (typeof CRM_ACTIVITY_TYPES)[number];

export const CRM_ACTIVITY_RESULT_MAX = 1000;
export const CRM_ACTIVITY_NOTE_MAX = 1000;

// ── Contacts ──

/** The link that opens an individual WhatsApp chat (Bolivia, +591): digits only, the country code added when missing. */
export function whatsappLink(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 7) return null;
  const withCountry = digits.startsWith('591') && digits.length >= 10 ? digits : `591${digits}`;
  return `https://wa.me/${withCountry}`;
}

// ── Segments (HU-CRM-04, 11) ──

export const SEGMENT_STATUSES = ['DRAFT', 'ACTIVE'] as const;
export type SegmentStatus = (typeof SEGMENT_STATUSES)[number];

export type SegmentCreditTerm = { mode: 'CASH' } | { mode: 'DAYS'; days: number } | { mode: 'UNTIL' };

/** The rules of a segment: a customer belongs to it when it meets every rule that is set. */
export interface SegmentRules {
  sectorId?: string | null;
  /** Customers whose last purchase was more than this many days ago, or that never bought. */
  lastPurchaseOverDays?: number | null;
  /** Customers whose percent discount is at least this (decimal string, 0–100). */
  minDiscountPercent?: string | null;
  creditTerm?: SegmentCreditTerm | null;
  assignedUserId?: string | null;
}

export type SegmentRulesError = 'NO_RULES' | 'LAST_PURCHASE_DAYS_INVALID' | 'DISCOUNT_INVALID' | 'CREDIT_TERM_INVALID';

/** Drops the rules that are not set and checks the ones that are. A segment needs at least one rule to be active. */
export function validateSegmentRules(rules: SegmentRules, options: { requireRule: boolean }): { error: SegmentRulesError | null; rules: SegmentRules } {
  const clean: SegmentRules = {};
  if (rules.sectorId) clean.sectorId = rules.sectorId;
  if (rules.assignedUserId) clean.assignedUserId = rules.assignedUserId;
  if (rules.lastPurchaseOverDays !== undefined && rules.lastPurchaseOverDays !== null) {
    const days = rules.lastPurchaseOverDays;
    if (!Number.isInteger(days) || days < 1 || days > 3650) return { error: 'LAST_PURCHASE_DAYS_INVALID', rules: clean };
    clean.lastPurchaseOverDays = days;
  }
  if (rules.minDiscountPercent !== undefined && rules.minDiscountPercent !== null && rules.minDiscountPercent !== '') {
    let value: Decimal;
    try {
      value = Decimal.of(rules.minDiscountPercent);
    } catch {
      return { error: 'DISCOUNT_INVALID', rules: clean };
    }
    if (value.isNegative() || value.isZero() || value.cmp(Decimal.of('100')) > 0) return { error: 'DISCOUNT_INVALID', rules: clean };
    clean.minDiscountPercent = value.toString();
  }
  if (rules.creditTerm) {
    if (rules.creditTerm.mode === 'DAYS') {
      const days = rules.creditTerm.days;
      if (!Number.isInteger(days) || days < 1 || days > CREDIT_MAX_TERM_DAYS) return { error: 'CREDIT_TERM_INVALID', rules: clean };
    }
    clean.creditTerm = rules.creditTerm;
  }
  if (options.requireRule && Object.keys(clean).length === 0) return { error: 'NO_RULES', rules: clean };
  return { error: null, rules: clean };
}

export type SegmentRuleDescription =
  | { kind: 'SECTOR'; sectorId: string }
  | { kind: 'LAST_PURCHASE_OVER_DAYS'; days: number }
  | { kind: 'MIN_DISCOUNT'; percent: string }
  | { kind: 'CREDIT_TERM'; term: SegmentCreditTerm }
  | { kind: 'SELLER'; userId: string };

/** The rules of a segment as a list the ERP turns into its summary ("Sector Minería · Sin compra hace más de 60 días"). */
export function describeSegmentRules(rules: SegmentRules): SegmentRuleDescription[] {
  const items: SegmentRuleDescription[] = [];
  if (rules.sectorId) items.push({ kind: 'SECTOR', sectorId: rules.sectorId });
  if (rules.lastPurchaseOverDays) items.push({ kind: 'LAST_PURCHASE_OVER_DAYS', days: rules.lastPurchaseOverDays });
  if (rules.minDiscountPercent) items.push({ kind: 'MIN_DISCOUNT', percent: rules.minDiscountPercent });
  if (rules.creditTerm) items.push({ kind: 'CREDIT_TERM', term: rules.creditTerm });
  if (rules.assignedUserId) items.push({ kind: 'SELLER', userId: rules.assignedUserId });
  return items;
}

export const SEGMENT_EXPORT_FORMATS = ['xlsx', 'csv'] as const;
export type SegmentExportFormat = (typeof SEGMENT_EXPORT_FORMATS)[number];

/** Opens one mail window with every address in BCC; longer than this the ERP copies the list instead (browsers cut long `mailto:`). */
export const MAILTO_MAX_LENGTH = 1800;

export function bccMailto(emails: readonly string[]): { href: string | null; tooLong: boolean } {
  const clean = [...new Set(emails.map((email) => email.trim()).filter(Boolean))];
  const href = `mailto:?bcc=${clean.map(encodeURIComponent).join(',')}`;
  return href.length > MAILTO_MAX_LENGTH ? { href: null, tooLong: true } : { href: clean.length > 0 ? href : null, tooLong: false };
}
