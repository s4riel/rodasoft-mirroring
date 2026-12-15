import { sweepModule } from './support/sweep';

/**
 * HU-CRM-01, HU-CRM-02, HU-CRM-03, HU-CRM-04, HU-CRM-05 · Responsive sweep of the crm module on the `tablet` (820×1180) and `mobile` (390×844) projects (tag @responsive): customers, opportunities, follow-up, segments and credit.
 * Every route of the module (support/routes.ts) fits the screen, shows its heading and its primary action and logs no console error.
 * The documents of the detail routes come from the demo seed or are created with the prefix E2E-RESP and removed afterwards.
 */
sweepModule('crm');
