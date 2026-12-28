import { HttpErrorResponse } from '@angular/common/http';
import { checkoutProblem, outcomeUnknown, type ProblemContext } from './checkout-errors';

const context: ProblemContext = { productName: (id) => `producto ${id}`, documentType: 5, expectedTotal: '10.00' };
const problem = (status: number, code: string, details?: unknown) => checkoutProblem(new HttpErrorResponse({ status, error: { code, details } }), context);

describe('checkout errors', () => {
  it('has a message with a way out for every code of the order endpoint', () => {
    const codes: [number, string][] = [
      [409, 'PRICE_CHANGED'],
      [409, 'INSUFFICIENT_STOCK'],
      [409, 'PRODUCT_NOT_FOR_SALE'],
      [400, 'PICKUP_POINT_UNAVAILABLE'],
      [400, 'SHIPPING_ZONE_UNAVAILABLE'],
      [400, 'DELIVERY_ADDRESS_REQUIRED'],
      [400, 'INVALID_BILLING_DOCUMENT'],
      [409, 'TOO_MANY_UNPAID_ORDERS'],
      [409, 'PAYMENT_NOT_CONFIGURED'],
      [429, 'TOO_MANY_REQUESTS'],
    ];
    for (const [status, code] of codes) {
      const found = problem(status, code);
      expect(found.code).toBe(code);
      expect(found.message.length).toBeGreaterThan(10);
    }
  });

  it('says the document rule by the reason', () => {
    expect(problem(400, 'INVALID_BILLING_DOCUMENT', { reason: 'FORMAT' }).fieldErrors?.documentNumber).toContain('NIT');
    expect(problem(400, 'INVALID_BILLING_DOCUMENT', { reason: 'COMPLEMENT' }).fieldErrors?.complement).toContain('complemento');
  });

  it('puts a validation message next to its field', () => {
    const found = problem(400, 'BAD_REQUEST', ['contact.email must be an email']);
    expect(found).toMatchObject({ code: 'VALIDATION_FAILED', step: 1, fieldErrors: { email: 'Revisa el correo o déjalo vacío.' } });
  });

  it('cannot tell what happened after a network or server error', () => {
    for (const status of [0, 408, 500, 502, 504]) expect(outcomeUnknown(new HttpErrorResponse({ status }))).toBe(true);
    for (const status of [400, 409, 429]) expect(outcomeUnknown(new HttpErrorResponse({ status }))).toBe(false);
    expect(problem(503, '').code).toBe('UNKNOWN_OUTCOME');
  });
});
