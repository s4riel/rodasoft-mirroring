import {
  activityDelayDays,
  activityTiming,
  bccMailto,
  boardColumns,
  creditStatus,
  creditTermLabel,
  daysBetweenDays,
  describeSegmentRules,
  formatCrmNumber,
  laPazWeek,
  proposedTermDays,
  reopenTarget,
  stageAfterQuoteLink,
  stageChangeEvent,
  stageProbability,
  validateCreditConditions,
  validateOpportunityClose,
  validateSegmentRules,
  whatsappLink,
} from './crm';
import { opportunityMachine, type OpportunityMachineStage } from './state-machine';

const OPEN: OpportunityMachineStage[] = ['PROSPECT', 'QUOTED', 'NEGOTIATION'];

describe('crm numbering', () => {
  it('prints each series with its digits', () => {
    expect(formatCrmNumber('customer', 1)).toBe('CL-001');
    expect(formatCrmNumber('opportunity', 12)).toBe('OP-0012');
    expect(formatCrmNumber('segment', 3)).toBe('SG-03');
  });
});

describe('opportunityMachine', () => {
  it('moves freely between open stages, in both directions', () => {
    for (const from of OPEN) {
      for (const to of OPEN) {
        if (from === to) continue;
        expect(opportunityMachine.next(from, stageChangeEvent(from, to))).toBe(to);
      }
    }
  });

  it('closes from any open stage', () => {
    for (const from of OPEN) {
      expect(opportunityMachine.next(from, 'win')).toBe('WON');
      expect(opportunityMachine.next(from, 'lose')).toBe('LOST');
    }
  });

  it('only reopens a closed opportunity, to an open stage', () => {
    for (const from of ['WON', 'LOST'] as const) {
      expect(opportunityMachine.can(from, 'win')).toBe(false);
      expect(opportunityMachine.can(from, 'toQuoted')).toBe(false);
      expect(opportunityMachine.next(from, stageChangeEvent(from, 'QUOTED'))).toBe('QUOTED');
    }
  });

  it('cannot stay where it is', () => {
    expect(opportunityMachine.can('QUOTED', stageChangeEvent('QUOTED', 'QUOTED'))).toBe(false);
    expect(opportunityMachine.can('WON', stageChangeEvent('WON', 'WON'))).toBe(false);
  });
});

describe('board and probabilities', () => {
  it('shows the open stages of the setting and the two closed ones', () => {
    expect(boardColumns(['PROSPECT', 'QUOTED', 'NEGOTIATION'])).toEqual(['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST']);
    expect(boardColumns(['QUOTED'])).toEqual(['QUOTED', 'WON', 'LOST']);
    expect(boardColumns([])).toEqual(['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST']);
  });

  it('gives each stage its probability', () => {
    const settings = { PROSPECT: 10, QUOTED: 30, NEGOTIATION: 60 };
    expect(stageProbability('QUOTED', settings)).toBe(30);
    expect(stageProbability('WON', settings)).toBe(100);
    expect(stageProbability('LOST', settings)).toBe(0);
  });

  it('reopens to the last open stage, or negotiation', () => {
    expect(reopenTarget('QUOTED')).toBe('QUOTED');
    expect(reopenTarget('WON')).toBe('NEGOTIATION');
    expect(reopenTarget(null)).toBe('NEGOTIATION');
  });

  it('moves a prospect to quoted when a quote is linked', () => {
    expect(stageAfterQuoteLink('PROSPECT')).toBe('QUOTED');
    expect(stageAfterQuoteLink('NEGOTIATION')).toBe('NEGOTIATION');
  });

  it('requires a reason to lose, not to win', () => {
    expect(validateOpportunityClose('LOST', null, null)).toBe('LOST_REASON_REQUIRED');
    expect(validateOpportunityClose('LOST', 'NOPE', null)).toBe('LOST_REASON_INVALID');
    expect(validateOpportunityClose('LOST', 'PRICE', 'x'.repeat(501))).toBe('LOST_COMMENT_TOO_LONG');
    expect(validateOpportunityClose('LOST', 'PRICE', 'caro')).toBeNull();
    expect(validateOpportunityClose('WON', null, null)).toBeNull();
  });
});

describe('credit conditions', () => {
  const none = { creditEnabled: false, creditTermDays: null, creditUntil: null };

  it('labels the term', () => {
    expect(creditTermLabel(none)).toEqual({ kind: 'CASH' });
    expect(creditTermLabel({ creditEnabled: true, creditTermDays: 30, creditUntil: null })).toEqual({ kind: 'DAYS', days: 30 });
    expect(creditTermLabel({ creditEnabled: true, creditTermDays: null, creditUntil: '2026-11-30' })).toEqual({ kind: 'UNTIL', day: '2026-11-30' });
  });

  it('tells cash, up to date and overdue apart', () => {
    expect(creditStatus(none, '0.00')).toBe('CASH');
    expect(creditStatus({ creditEnabled: true }, '0.00')).toBe('UP_TO_DATE');
    expect(creditStatus({ creditEnabled: true }, '10.00')).toBe('OVERDUE');
  });

  it('proposes the days, or the days left to the limit date', () => {
    expect(proposedTermDays({ creditEnabled: true, creditTermDays: 15, creditUntil: null }, '2026-11-24')).toEqual({ ok: true, days: 15 });
    expect(proposedTermDays({ creditEnabled: true, creditTermDays: null, creditUntil: '2026-11-30' }, '2026-11-24')).toEqual({ ok: true, days: 6 });
    expect(proposedTermDays({ creditEnabled: true, creditTermDays: null, creditUntil: '2026-11-24' }, '2026-11-24')).toEqual({ ok: false, reason: 'CREDIT_EXPIRED' });
    expect(proposedTermDays(none, '2026-11-24')).toEqual({ ok: false, reason: 'CREDIT_NOT_ENABLED' });
  });

  it('validates the conditions and the reason', () => {
    const today = '2026-11-24';
    expect(validateCreditConditions({ mode: 'CASH', reason: '' }, today)).toEqual({ error: 'CREDIT_REASON_REQUIRED' });
    expect(validateCreditConditions({ mode: 'DAYS', termDays: 0, reason: 'x' }, today)).toEqual({ error: 'CREDIT_TERM_INVALID' });
    expect(validateCreditConditions({ mode: 'DAYS', termDays: 366, reason: 'x' }, today)).toEqual({ error: 'CREDIT_TERM_INVALID' });
    expect(validateCreditConditions({ mode: 'UNTIL', until: '2026-11-24', reason: 'x' }, today)).toEqual({ error: 'CREDIT_UNTIL_PAST' });
    expect(validateCreditConditions({ mode: 'UNTIL', until: '2026-02-31', reason: 'x' }, today)).toEqual({ error: 'CREDIT_TERM_INVALID' });
    expect(validateCreditConditions({ mode: 'DAYS', termDays: 30, reason: 'x' }, today)).toEqual({
      error: null,
      creditEnabled: true,
      creditTermDays: 30,
      creditUntil: null,
    });
    expect(validateCreditConditions({ mode: 'UNTIL', until: '2026-12-31', reason: 'x' }, today)).toEqual({
      error: null,
      creditEnabled: true,
      creditTermDays: null,
      creditUntil: '2026-12-31',
    });
    expect(validateCreditConditions({ mode: 'CASH', reason: 'x' }, today)).toEqual({ error: null, creditEnabled: false, creditTermDays: null, creditUntil: null });
  });
});

describe('La Paz days and weeks', () => {
  it('builds the Monday-to-Sunday week of a day', () => {
    const week = laPazWeek('2026-11-26'); // Thursday
    expect(week.from).toBe('2026-11-23');
    expect(week.to).toBe('2026-11-29');
    expect(week.days).toHaveLength(7);
    expect(week.start.toISOString()).toBe('2026-11-23T04:00:00.000Z');
    expect(week.end.toISOString()).toBe('2026-11-30T04:00:00.000Z');
    expect(laPazWeek('2026-11-29').from).toBe('2026-11-23');
    expect(laPazWeek('2026-11-23').from).toBe('2026-11-23');
  });

  it('counts the days between two days', () => {
    expect(daysBetweenDays('2026-11-24', '2026-11-30')).toBe(6);
    expect(daysBetweenDays('2026-11-30', '2026-11-24')).toBe(-6);
  });

  it('counts the delay in La Paz days, not in hours', () => {
    const now = new Date('2026-11-24T15:00:00Z'); // 11:00 on the 24th in La Paz
    expect(activityDelayDays(new Date('2026-11-24T05:00:00Z'), now)).toBe(0); // 01:00 the same day
    expect(activityDelayDays(new Date('2026-11-23T20:00:00Z'), now)).toBe(1); // 16:00 the day before
    expect(activityDelayDays(new Date('2026-11-21T20:00:00Z'), now)).toBe(3);
    expect(activityDelayDays(new Date('2026-11-25T20:00:00Z'), now)).toBe(0);
  });

  it('times an activity', () => {
    const now = new Date('2026-11-24T15:00:00Z');
    expect(activityTiming({ scheduledAt: new Date('2026-11-24T20:00:00Z'), completedAt: null }, now)).toBe('TODAY');
    expect(activityTiming({ scheduledAt: new Date('2026-11-22T20:00:00Z'), completedAt: null }, now)).toBe('OVERDUE');
    expect(activityTiming({ scheduledAt: new Date('2026-11-26T20:00:00Z'), completedAt: null }, now)).toBe('UPCOMING');
    expect(activityTiming({ scheduledAt: new Date('2026-11-22T20:00:00Z'), completedAt: now }, now)).toBe('DONE');
  });
});

describe('contacts', () => {
  it('builds the WhatsApp link with the Bolivian country code', () => {
    expect(whatsappLink('7123 4567')).toBe('https://wa.me/59171234567');
    expect(whatsappLink('+591 71234567')).toBe('https://wa.me/59171234567');
    expect(whatsappLink('123')).toBeNull();
  });
});

describe('segments', () => {
  it('drops empty rules and requires one to activate', () => {
    expect(validateSegmentRules({}, { requireRule: true }).error).toBe('NO_RULES');
    expect(validateSegmentRules({}, { requireRule: false }).error).toBeNull();
    expect(validateSegmentRules({ sectorId: '', lastPurchaseOverDays: null }, { requireRule: true }).error).toBe('NO_RULES');
  });

  it('checks each rule', () => {
    expect(validateSegmentRules({ lastPurchaseOverDays: 0 }, { requireRule: true }).error).toBe('LAST_PURCHASE_DAYS_INVALID');
    expect(validateSegmentRules({ minDiscountPercent: '150' }, { requireRule: true }).error).toBe('DISCOUNT_INVALID');
    expect(validateSegmentRules({ minDiscountPercent: 'abc' }, { requireRule: true }).error).toBe('DISCOUNT_INVALID');
    expect(validateSegmentRules({ creditTerm: { mode: 'DAYS', days: 0 } }, { requireRule: true }).error).toBe('CREDIT_TERM_INVALID');
    const ok = validateSegmentRules({ sectorId: 's1', lastPurchaseOverDays: 60, minDiscountPercent: '5' }, { requireRule: true });
    expect(ok.error).toBeNull();
    expect(ok.rules).toMatchObject({ sectorId: 's1', lastPurchaseOverDays: 60 });
  });

  it('describes the rules as data', () => {
    expect(describeSegmentRules({ sectorId: 's1', lastPurchaseOverDays: 60 })).toEqual([
      { kind: 'SECTOR', sectorId: 's1' },
      { kind: 'LAST_PURCHASE_OVER_DAYS', days: 60 },
    ]);
  });

  it('builds a BCC mailto, or says it is too long', () => {
    expect(bccMailto(['a@x.com', 'a@x.com', 'b@x.com']).href).toBe('mailto:?bcc=a%40x.com,b%40x.com');
    expect(bccMailto([]).href).toBeNull();
    expect(bccMailto(Array.from({ length: 200 }, (_, i) => `customer${i}@example.com`)).tooLong).toBe(true);
  });
});
