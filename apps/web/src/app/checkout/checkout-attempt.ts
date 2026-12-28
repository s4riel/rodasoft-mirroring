import type { CreateStoreOrderInput } from '@rodasoft/domain';

export const ATTEMPT_KEY = 'rs-checkout-attempt';
/** `localStorage`: the key of a purchase without an answer and a fingerprint of its body, nothing typed by the buyer. */
export const PENDING_KEY = 'rs-checkout-pending';
/** how long another tab, or a later visit, takes the same key for the same body */
export const PENDING_MS = 24 * 3_600_000;
/** how long a reload sends an unanswered attempt again without being asked */
export const REPLAY_MS = 10 * 60_000;

/**
 * A purchase that was sent and has no definitive answer yet. The key and the exact body are kept from before the request, so
 * asking again (after a network error or a reload) returns the order the first request made instead of a second one.
 */
export interface CheckoutAttempt {
  key: string;
  body: CreateStoreOrderInput;
  /** when it was first sent */
  at: number;
}

export interface PendingPurchase {
  key: string;
  print: string;
  at: number;
}

/** A short hash (FNV-1a) that tells two bodies apart; the server still compares the whole body behind a key. */
export function fingerprint(body: CreateStoreOrderInput): string {
  let hash = 0x811c9dc5;
  const text = JSON.stringify(body);
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}-${hash.toString(16)}`;
}

export function parsePending(stored: unknown, now: number): PendingPurchase | null {
  const value = stored as Partial<PendingPurchase> | null;
  if (typeof value?.key !== 'string' || typeof value.print !== 'string' || typeof value.at !== 'number') return null;
  return now - value.at < PENDING_MS ? { key: value.key, print: value.print, at: value.at } : null;
}

/** 32 random hex characters; `getRandomValues` also works outside secure contexts. */
export function newIdempotencyKey(crypto: Pick<Crypto, 'getRandomValues'>): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function parseAttempt(stored: unknown): CheckoutAttempt | null {
  const value = stored as Partial<CheckoutAttempt> | null;
  if (typeof value?.key !== 'string' || !Array.isArray(value.body?.items) || !value.body.billing) return null;
  return { key: value.key, body: value.body, at: typeof value.at === 'number' ? value.at : 0 };
}
