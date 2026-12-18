/** Keys whose value never leaves the server in the audit viewer: credentials and secrets. */
const SENSITIVE_KEY = /pass(word)?|secret|token|hash|authorization|api[-_]?key|cookie|private[-_]?key|otp|pin$/i;
export const REDACTED = '[REDACTED]';

/** A copy of an audit `before`/`after` with the value of every sensitive key replaced, at any depth. */
export function redactAudit(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAudit);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, SENSITIVE_KEY.test(key) ? REDACTED : redactAudit(inner)]));
  }
  return value;
}
