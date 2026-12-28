import { computed, inject, type Signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { whatsappUrl } from '@rodasoft/domain';
import { SiteContentApi } from '../data-access/site-content.api';
import { WHATSAPP } from './site-placeholders';

/** A `wa.me` link cannot attach a file, so the message asks the buyer to add the photo. */
export const UNKNOWN_PART_MESSAGE = 'Hola Rodalaser, no sé qué rodamiento necesito. Voy a adjuntar una foto de la pieza. Es de: ';

/** A WhatsApp link to the store with `message`: a branch number saved in the ERP, else the placeholder of the site. Call it in an injection context. */
export function injectStoreWhatsapp(message: () => string): Signal<string> {
  const content = inject(SiteContentApi);
  const branches = rxResource({ stream: () => content.branches() });
  return computed(() => {
    const phone = (branches.hasValue() ? branches.value().find((b) => b.whatsapp)?.whatsapp : null) ?? WHATSAPP.phone;
    return whatsappUrl(phone, message());
  });
}

/** The guide's WhatsApp link. Call it in an injection context. */
export function injectUnknownPartWhatsapp(): Signal<string> {
  return injectStoreWhatsapp(() => UNKNOWN_PART_MESSAGE);
}
