import { sweepModule } from './support/sweep';

/**
 * HU-COM-07, HU-COM-09, HU-COM-13, HU-COM-15, HU-COM-18, HU-COM-20 · Responsive sweep of the purchasing module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): suppliers, orders, receipts, imports, purchase invoices and payables.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('purchasing', {
  without: [
    '/purchasing/receipts/new',
    '/purchasing/imports',
    '/purchasing/invoices/:purchaseInvoice',
  ],
});
