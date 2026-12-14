import { sweepModule } from './support/sweep';

/**
 * HU-VEN-12, HU-VEN-16, HU-VEN-19, HU-VEN-21, HU-VEN-22, HU-VEN-26, HU-VEN-29 · Responsive sweep of the sales module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): quotes, orders, sales history, returns, cash register, prices and approvals.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
// screens that show no button on a small screen: read-only lists and details, or a form whose button appears after a choice
sweepModule('sales', {
  without: [
    '/sales/orders',
    '/sales/returns/:saleReturn',
    '/sales/cash-register/shifts/:shift/review',
    '/sales/approvals',
  ],
});
