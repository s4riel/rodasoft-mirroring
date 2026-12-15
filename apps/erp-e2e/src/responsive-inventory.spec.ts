import { sweepModule } from './support/sweep';

/**
 * HU-INV-01, HU-INV-03, HU-INV-05, HU-INV-06, HU-INV-07, HU-INV-09, HU-INV-10 · Responsive sweep of the inventory module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): products and their sheet, equivalences, warehouses, transfers, adjustments and the kardex.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('inventory', {
  without: [
    '/inventory/transfers/incoming',
  ],
});
