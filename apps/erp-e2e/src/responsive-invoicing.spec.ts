import { sweepModule } from './support/sweep';

/**
 * HU-FAC-01, HU-FAC-04, HU-FAC-11, HU-FAC-13, HU-FAC-18, HU-FAC-22 · Responsive sweep of the invoicing module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): invoices, credit notes, SIAT status, VAT books and the fiscal settings.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('invoicing', {
  without: [
    '/invoicing/notes',
  ],
});
