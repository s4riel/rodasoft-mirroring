import type { PublicBranch } from '@rodasoft/domain';

/** `LocalBusiness` JSON-LD of a branch (HU-WEB-14). Only what is known goes in: a missing address or position is left out. */
export function branchJsonLd(branch: PublicBranch, company: string, siteUrl: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${siteUrl}/contacto#sucursal-${branch.code}`,
    name: `${company} · ${branch.name}`,
    url: `${siteUrl}/contacto#sucursales`,
    address: {
      '@type': 'PostalAddress',
      ...(branch.address ? { streetAddress: branch.address } : {}),
      addressLocality: branch.city,
      addressCountry: 'BO',
    },
    ...(branch.phone ? { telephone: branch.phone } : {}),
    ...(branch.latitude !== null && branch.longitude !== null
      ? { geo: { '@type': 'GeoCoordinates', latitude: branch.latitude, longitude: branch.longitude } }
      : {}),
  };
}

/** Google Maps directions as a plain link (no key, nothing loaded in the page); null when there is nowhere to point to. */
export function directionsUrl(branch: PublicBranch): string | null {
  const destination =
    branch.latitude !== null && branch.longitude !== null
      ? `${branch.latitude},${branch.longitude}`
      : branch.address
        ? `${branch.address}, ${branch.city}, Bolivia`
        : null;
  return destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : null;
}
