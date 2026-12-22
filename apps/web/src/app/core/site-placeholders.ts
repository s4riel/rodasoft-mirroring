/**
 * Every text and number of the content pages that the client has NOT confirmed yet, in one place. Nothing here is a confirmed fact:
 * review each block with the client and replace it before launch. Pages mark these as "Por confirmar" / "Borrador".
 * Branch data, news and banners are not here: they are edited in the ERP (Tienda en línea › Contenido web).
 */
import { parseContent } from '@rodasoft/domain';
import { HOME_WHATSAPP } from '../pages/home/home.sample-data';

/** PLACEHOLDER: main WhatsApp number (the same placeholder as the Home). A branch number saved in the ERP takes precedence. */
export const WHATSAPP = { phone: HOME_WHATSAPP.phone, message: HOME_WHATSAPP.message };

/** Background video of "Nosotros" (HU-WEB-13). Not supplied yet: with `null` the page shows the workshop photo of the Home. */
export const ABOUT_VIDEO: { webm?: string; mp4?: string } | null = null;

/** DRAFT: mission and vision, written for review. */
export const ABOUT_MISSION =
  'Que cada taller, industria y conductor consiga el repuesto correcto, a tiempo y con asesoría de quien lo conoce.';
export const ABOUT_VISION =
  'Ser la primera opción en Cochabamba cuando se busca un rodamiento o un repuesto industrial y automotriz.';

/** DRAFT: the import process. The client has not described the real steps. */
export const IMPORT_STEPS: readonly { title: string; description: string }[] = [
  { title: 'Selección', description: 'Elegimos marcas y referencias según lo que pide el mercado.' },
  { title: 'Importación', description: 'Traemos la mercadería y la recibimos en nuestros almacenes.' },
  { title: 'Control', description: 'Verificamos códigos y medidas antes de ponerla a la venta.' },
  { title: 'Entrega', description: 'Retira en sucursal o coordina el envío.' },
];

/** PLACEHOLDER: the team. Names and photos need the client and the permission of each person. */
export const TEAM: readonly { role: string; name: string }[] = [
  { role: 'Gerencia', name: 'Nombre por confirmar' },
  { role: 'Ventas', name: 'Nombre por confirmar' },
  { role: 'Almacén', name: 'Nombre por confirmar' },
];

/** Certifications and official distributorships: none confirmed, so the page shows no section while this is empty. */
export const CERTIFICATIONS: readonly string[] = [];

export interface Policy {
  id: string;
  title: string;
  /** `## ` headings and `- ` lists, as `parseContent` reads them */
  body: string;
}

/** DRAFT policy texts for the client (and their lawyer) to review. `[…]` marks what only the client can decide. */
export const POLICY_DRAFTS: readonly Policy[] = [
  {
    id: 'compras',
    title: 'Política de compras',
    body: `Los precios se muestran en bolivianos (Bs). Cada compra se factura según las normas del Servicio de Impuestos Nacionales.

## Pedidos y pagos
- El pedido se confirma cuando verificamos el pago.
- Medios de pago aceptados: [por confirmar].
- Plazo para pagar un pedido antes de que se anule: [por confirmar].

## Cambios y devoluciones
- Plazo para pedir un cambio o devolución: [por confirmar].
- Condiciones del producto y del empaque: [por confirmar].
- Garantía por marca: [por confirmar].`,
  },
  {
    id: 'envios',
    title: 'Política de envíos y retiro',
    body: `Puedes retirar tu pedido en una de nuestras sucursales en Cochabamba o pedir que lo enviemos.

## Retiro en sucursal
- Avisamos cuando el pedido está listo.
- Plazo para retirarlo: [por confirmar].

## Envíos
- Zonas de envío: [por confirmar].
- Costo del envío: [por confirmar].
- Plazo de entrega: [por confirmar].`,
  },
  {
    id: 'privacidad',
    title: 'Política de privacidad',
    body: `Usamos los datos que nos das (nombre, correo, teléfono, NIT o CI) para atender tu consulta o pedido y para facturar.

## Qué guardamos
- Los mensajes del formulario de contacto.
- Los datos de tus pedidos y facturas, el tiempo que exige la norma.

## Tus derechos
- Puedes pedir ver, corregir o borrar tus datos escribiendo a [correo por confirmar].
- Con quién se comparten los datos y por cuánto tiempo se guardan: [por confirmar].`,
  },
];

export const policyBlocks = (policy: Policy) => parseContent(policy.body);
