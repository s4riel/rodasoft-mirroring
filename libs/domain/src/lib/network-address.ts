/**
 * Whether an IP address points inside the machine or the private network: loopback, private, link-local (cloud metadata lives at
 * 169.254.169.254), carrier-grade NAT, unspecified, broadcast and multicast, in IPv4 and IPv6. A mail server typed by a tenant must
 * never resolve to one of these outside development (HU-CFG-05). Anything that is not a valid IP counts as internal: when in doubt, refuse.
 */
export function isInternalAddress(address: string): boolean {
  const ip = address.trim().replace(/^\[|\]$/g, '');
  const v4 = parseIPv4(ip);
  if (v4) return isInternalIPv4(v4);
  const v6 = parseIPv6(ip);
  if (!v6) return true;
  // ::ffff:a.b.c.d (IPv4-mapped) and ::a.b.c.d (IPv4-compatible) are judged by the IPv4 address they carry
  const embedded = v6.slice(0, 5).every((g) => g === 0) && (v6[5] === 0xffff || v6[5] === 0) ? [v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff] : null;
  if (embedded && !(v6[5] === 0 && v6[6] === 0 && v6[7] <= 1)) return isInternalIPv4(embedded);
  if (v6.every((g) => g === 0)) return true; // ::
  if (v6.slice(0, 7).every((g) => g === 0) && v6[7] === 1) return true; // ::1
  const first = v6[0];
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

function isInternalIPv4([a, b]: number[]): boolean {
  return (
    a === 0 || // 0.0.0.0/8 unspecified
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 carrier-grade NAT
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224 // multicast, reserved and broadcast
  );
}

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  const bytes = parts.map(Number);
  return bytes.every((n) => n <= 255) ? bytes : null;
}

/** The eight 16-bit groups of an IPv6 address, or `null` when it is not one. */
function parseIPv6(ip: string): number[] | null {
  const zone = ip.indexOf('%');
  const text = zone >= 0 ? ip.slice(0, zone) : ip;
  if (!text.includes(':') || (text.match(/::/g) ?? []).length > 1) return null;
  let tail: number[] = [];
  let body = text;
  const dotted = text.lastIndexOf('.');
  if (dotted >= 0) {
    const cut = text.lastIndexOf(':');
    const v4 = parseIPv4(text.slice(cut + 1));
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    body = text.slice(0, cut + 1);
    if (!body.endsWith('::')) body = body.slice(0, -1); // "::ffff:" loses its colon, "1::" keeps both
  }
  const [head, rest] = body.split('::');
  const group = (s: string | undefined): number[] | null => {
    if (!s) return [];
    const out = s.split(':').map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN));
    return out.some(Number.isNaN) ? null : out;
  };
  const left = group(head);
  const right = group(rest);
  if (!left || !right) return null;
  const known = [...left, ...right, ...tail];
  if (!body.includes('::')) return known.length === 8 ? known : null;
  if (known.length > 7) return null;
  return [...left, ...new Array<number>(8 - known.length).fill(0), ...right, ...tail];
}
