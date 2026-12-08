import { isInternalAddress } from '@rodasoft/domain';
import { lookup } from 'node:dns/promises';

type Lookup = (host: string) => Promise<{ address: string }[]>;
const resolveAll: Lookup = (host) => lookup(host, { all: true });

/** Development and tests keep Mailpit on `localhost` working; everywhere else a tenant-typed host must not reach the internal network. */
export const internalMailHostsAllowed = (): boolean => ['development', 'test'].includes(process.env['NODE_ENV'] ?? 'development');

/**
 * Whether the SMTP host a tenant typed may be used: outside development it is refused when it resolves to a private, loopback,
 * link-local or unspecified address (otherwise the worker could be pointed at the internal network). A name that does not resolve
 * is let through here: the worker checks again at every send and the test e-mail reports the failure.
 */
export async function isMailHostAllowed(host: string, resolve: Lookup = resolveAll): Promise<boolean> {
  if (internalMailHostsAllowed()) return true;
  let addresses: { address: string }[];
  try {
    addresses = await resolve(host.trim());
  } catch {
    return true;
  }
  return addresses.every((a) => !isInternalAddress(a.address));
}
