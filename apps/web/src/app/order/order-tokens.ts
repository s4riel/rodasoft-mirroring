import { readJson, writeJson } from '../checkout/browser-storage';

export const ORDERS_KEY = 'rs-orders';
/** enough for a regular buyer; older ones are forgotten */
const MAX_ORDERS = 20;

type StoredOrder = { code: string; token: string };

const list = (storage: Pick<Storage, 'getItem'> | null): StoredOrder[] => {
  const value = readJson(storage, ORDERS_KEY);
  return Array.isArray(value)
    ? (value as (Partial<StoredOrder> | null)[]).filter((o): o is StoredOrder => typeof o?.code === 'string' && typeof o.token === 'string')
    : [];
};

/** Only the order number and its secret are kept on this device: no personal data. */
export const readOrderToken = (storage: Pick<Storage, 'getItem'> | null, code: string): string | null =>
  list(storage).find((order) => order.code === code)?.token ?? null;

/** @returns false when the browser does not keep it */
export function saveOrderToken(storage: Pick<Storage, 'getItem' | 'setItem'> | null, code: string, token: string): boolean {
  return writeJson(storage, ORDERS_KEY, [{ code, token }, ...list(storage).filter((order) => order.code !== code)].slice(0, MAX_ORDERS));
}

/** The token written after `#`, which browsers never send to a server. */
export const tokenFromFragment = (fragment: string | null | undefined): string | null =>
  fragment ? new URLSearchParams(fragment).get('t') || null : null;

export const orderLink = (origin: string, code: string, token: string): string =>
  `${origin}/pedido/${encodeURIComponent(code)}#t=${encodeURIComponent(token)}`;
