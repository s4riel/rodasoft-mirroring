# Client decisions

Source: "Decisiones" sheet of Product Backlog v2 (re-checked 3 Nov 2026). #5, #20 and #53 have answers; the rest are open.

## Inventory

Rule: while a decision is open, it is **parameterized in Settings** (per-company settings table) with the default value below. It is not fixed in code.

| No. | Question | Stories | Default value meanwhile |
|---|---|---|---|
| 32 | Required technical fields per type; alternative units, lots and SKU format | HU-INV-06 | Required: code, brand, category, price and, for bearings, d × D × B. A single unit per product. No lots. Sequential internal SKU per company (`RL-000001`) |
| 33 | What happens with brands that do not exist on import? | HU-INV-10 | The row gets an error "Marca no existe"; the brand is not created automatically |
| 34 | Who approves equivalence links? | HU-INV-13 | Permission `inventory.equivalences.approve`; approval not mandatory (saved on linking, with audit) |
| 35 | Is sending a partial transfer (only the correct lines) allowed? | HU-INV-19 (retired) | **Obsolete.** No: sending is blocked while there are errors |
| 36 | Limit amount or quantity and who approves transfers | HU-INV-20 (retired) | **Obsolete.** (Original default: Setting `transfers.approvalThresholdPieces` and `...Value` per company; no configured limit = never asks for approval. Whoever has `inventory.transfers.approve` approves) |
| 37 | Who approves adjustments and from what amount? | HU-INV-23 (retired) | **Obsolete.** (Original default: Same as 36 with `adjustments.approvalThresholdValue`; permission `inventory.adjustments.approve`) |
| 38 | Official brand logos | HU-INV-01, HU-INV-06 | Show the brand name as text; the logo is optional (`logoUrl` null) |
| 52 | Real list of categories and subcategories and which technical fields each requires | HU-INV-01, HU-INV-06 | Seed the 8 sample categories; attributes defined per category (see `design-notes.md`) |

Sample categories (DEMO): Rodamientos, Retenes y sellos, Correas y poleas, Cadenas y piñones, Lubricantes y grasas, Herramientas, Accesorios, Acoples.
Flags per brand (DEMO): SKF→SE, NSK→JP, FAG→DE, INA→DE, NTN→JP, Fersa→ES, Gates→US.

## Sales (HU-VEN)

Same rule: parameterize in the per-company settings table with the default below. `—` means no default is needed.

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| 3 | Fixed cash float and how many registers per branch | VEN-01 | The float is typed when the shift opens; one register per SIAT point of sale |
| 4 | How to invoice customers without NIT | VEN-05 | Consumer-final invoice (NIT 0, name "S/N") |
| 5 | Maximum discount per role and who approves | VEN-06, 35, 37 | **Answered 3 Nov:** the discount is set per customer (percent or fixed Bs per sale) when the customer is registered and applies to all their sales; no manual POS discounts, no approvals (HU-VEN-37) |
| 6 | QR provider | VEN-08 | Mock `PaymentProvider` adapter; manual confirmation by the cashier |
| 7 | Is mixed payment accepted? | VEN-09 | Yes (setting `sales.allowMixedPayment`) |
| 8 | Card terminal provider | VEN-10 | Mock adapter; cashier reports approved/declined |
| 9 | Print on 80 mm ticket or letter | VEN-11 | Both templates; 80 mm is the default |
| 10 | Legal deadline to cancel in SIAT | VEN-14 | Setting `sales.cancellationWindowDays`, no limit until answered |
| 11 | Who approves cancellations | VEN-15, FAC-10 | Permission `sales.cancellations.approve` |
| 12 | Default quote validity | VEN-18 | 7 days (`sales.quoteValidityDays`) |
| 13 | Sell with stock from another branch (reserve + transfer) | VEN-19, 32 | No: reservation only against the order's branch. **Exception, web orders only (23 Dec 2026, user):** a pickup order is gathered at the pickup branch and, when no single branch holds a whole order, the store accepts it, reserves in each warehouse and the company gathers the goods with transfers before dispatching (see `docs/plans/store/S4-cart.md`). Counter orders keep the old rule |
| 14 | Partial dispatch and invoicing | VEN-20 | Allowed (`sales.allowPartialDispatch`) |
| 15 | Return deadline, approval limit, refund methods | VEN-21 | No deadline (`sales.returnWindowDays`); no approval limit (`sales.returnApprovalLimit`, permission `sales.returns.approve` decides above it); refund in cash, store credit or transfer (as in Figma) |
| 16 | Cash expense limit without approval | VEN-22 | No limit configured = never asks |
| 17 | Policy for cash differences | VEN-24 | Any difference needs Accounting review (`sales.cash-register.review`; tolerance setting `sales.cashDifferenceTolerance`, `0.00`). The reviewer approves it or asks for a recount (`OBSERVED`, final, comment required); nobody reviews their own shift |
| 18 | Who can change prices | VEN-26 | Permission `sales.prices.edit` (Management). One price per product and company; every change (Precios screen, inventory form, Excel import) is kept in `price_changes` |
| 19 | Do bulk price changes need approval? | VEN-27 | No; applied with preview and audit. Setting `sales.bulkPriceRequiresApproval` (`false`): when a company turns it on, applying is refused (`BULK_PRICE_APPROVAL_REQUIRED`) until the approval flow of a later story exists |
| 20 | Do discount rules stack? | VEN-28 | **Obsolete (3 Nov):** discount rules were replaced by the per-customer discount (#5) |
| 53 | Credit sales: to whom, limit, terms | VEN-34, CRM-05 | **Answered 22 Oct:** credit is a yes/no flag on the customer, no amount limit, variable terms (5, 15, 30 days or other). The terms offered are the setting `sales.creditTermDays` (`[5, 15, 30]`) plus "Otro" (1 to 365 days) |
| 54 | Rounding rule (integer or Bs 0.50); who sees costs in exported lists | VEN-35, REP-07 | `sales.roundingMode` = `NONE` until answered; costs only with `inventory.costs.view` |

When the client answers, update this table and the Sheet, and change the default value in the settings seed.

## Invoicing (HU-FAC)

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| — | Contingency when the SIAT is down | FAC-01…10, 14…17 | **Answered 12 Nov (client rule):** no contingency. The invoice stays `PENDING` ("No facturada en SIAT"), nothing is retried, the ERP says which invoices are still not issued when the SIAT is back and a person issues them. HU-FAC-14…17 retired |
| 21 | Is a NIT exception allowed and who approves it | FAC-08 | Allowed (`invoicing.allowNitException` = `true`); approved with `invoicing.nit-exception.approve` |
| 22 | Cancellation reasons and deadline | FAC-09, FAC-10 | The four SIN reasons as the catalogue (replaced by the synced one in HU-FAC-25); deadline = `sales.cancellationWindowDays` (no limit) |
| 31 | Modality and economic sector | FAC-04 | Modality read from `SiatSettings.modality`; sector 1 (purchase-sale) |

| — | Credit notes without a return (price adjustment) | FAC-12 | **Not allowed** (`invoicing.allowPriceAdjustmentNotes` = `false`): a note is born from a return. When a company turns it on, the invoice offers a form to credit money on its lines, never more than was invoiced |
| — | Layout of the VAT books and export formats | FAC-18, FAC-20 | `invoicing.vatBookFormat` = `SIN_LCV` (the SIN "Libro de Compras y Ventas" columns, to confirm with the accountant) and `invoicing.vatBookExportFormats` = `['XLSX', 'CSV']` |
| — | Warning before a CUIS/CUFD expires | FAC-13 | `invoicing.cufdWarnHours` = `6` |

| 29 | Who delivers and renews the signature and the SIAT credentials | FAC-23 | Management uploads them in the ERP (Configuración fiscal); warning `invoicing.signatureWarnDays` = `30` |
| 30 | How SIN codes are assigned and who homologates | FAC-26 | Per product, by hand or Excel, by whoever holds `invoicing.settings.manage`; `invoicing.requireHomologation` = `false` (a product without code uses the default code) |
| 31 | Modality and document sectors | FAC-22 | `SiatSettings.modality` (unchanged) and `invoicing.documentSectors` = `[1, 24]` |
| — | Closing a VAT period | FAC-21 | **Answered 16 Nov (planning):** a closed period locks its books and its cancellations (an invoice of it is corrected with a credit note); states `OPEN → CLOSED → FILED`; a closed period can be reopened with a reason (audited), a filed one cannot |

The credit note and cancellation reasons come from the synced SIN catalogue once a company has synced it (HU-FAC-25); until then the built-in lists are used. A VAT book period is a draft until it is closed (HU-FAC-21).

Cancellation never moves stock or cash without the SIAT: if it is offline or refuses, the approval is blocked and the request stays pending.

## Purchasing (HU-COM)

Same rule: parameterize in the per-company settings table with the default below. Questions added to the Sheet on 19 Nov 2026 from the "PENDIENTE (cliente)" note of CO-00 and the gaps of the design. The keys are the ones the code reads (`libs/domain/src/lib/company-settings.ts`).

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| 55 | How import expenses are apportioned (FOB value, weight or quantity) and to which products (all or only received) | COM-04, COM-17 | `purchasing.apportionmentBasis` = `FOB_VALUE` and `purchasing.apportionmentScope` = `ALL_PRODUCTS`, both editable per file in CO-16 |
| 56 | From what amount a purchase order needs Management approval | COM-02, COM-11 | `purchasing.approvalThreshold` (money, Bs), default `null` = every order needs approval. With a value, an order whose total in Bs (total × its rate) is below it goes `DRAFT → APPROVED` when it is submitted, with no approval request and the audit entry `autoApproved: true`. An order at or above the threshold waits for Management (`purchasing.orders.approve`) |
| 57 | Is partial receipt allowed; how are excess and damaged goods recorded | COM-03, COM-14 | **No partial receipts: all or nothing** (client, 2026-11-23). One receipt brings the whole order; a short or excess receipt is refused (received = pending on every line). There is no setting and no shortfall adjustment |
| 58 | Which exchange rate USD documents use | COM-02, COM-04, COM-20 | `purchasing.usdExchangeRate`, default `'6.96'` (scale 4). Each USD order, invoice, payment and import file stores the rate when it is saved; a Bs document stores `1`. Later documents keep the rate of their own date |
| 59 | Partial payments and several documents in one payment | COM-06 | Both allowed (`purchasing.allowPartialPayments` = `true`), through payment allocations |
| 60 | Days before the due date that make a document "Por vencer" | COM-20 | `purchasing.dueSoonDays` = `7` |
| — | Does a domestic receipt update the average cost | COM-03 | `purchasing.updateCostOnReceipt` = `true`: the weighted average uses the cost of the order times its rate. An import receipt never updates it; the confirmation of the file does (HU-COM-17) |

Sending a purchase order to approval creates a generic `ApprovalRequest` of type `PURCHASE_ORDER`. "Observar" stores the request as `REJECTED` and the audit entry says `query`, to avoid a new status; the order goes back to the draft and a new submission opens a new request.

## CRM (HU-CRM)

Same rule: parameterize in the per-company settings with the default below. Questions added to the Sheet on 24 Nov 2026 while detailing the CRM stories. Defaults below are the ones the build uses (they follow the CRM Figma frames where those differ from the first proposal).

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| 61 | Sales pipeline stages | CRM-02, CRM-09 | **From the Figma frames:** `crm.opportunityStages` = `PROSPECT`, `QUOTED`, `NEGOTIATION` ("Prospecto", "Cotizado", "Negociación"), plus `WON` / `LOST` ("Ganada", "Perdida") that always show; there is no "Calificado". Open stages move freely, also backwards; a closed one is reopened to the last open stage it had. Win probability per stage is the setting `crm.stageProbabilities` (`PROSPECT` 10, `QUOTED` 30, `NEGOTIATION` 60; won 100, lost 0) |
| 62 | Does each seller see only their own customers and opportunities, or all | CRM-01, CRM-02, CRM-08 | `crm.visibility` = `ALL`; with `OWN`, users without `crm.customers.view-all` only see the customers assigned to them and the opportunities they own. Activities are always the seller's own unless `crm.activities.view-all` |
| 63 | Fields used to segment; the list of sectors | CRM-04, CRM-06 | **From the Figma frames:** rules on sector, days since the last purchase, minimum discount %, credit term and assigned seller (no city, brand or frequency rules, no manual members). Sectors are a per-company catalog seeded with "Minería", "Transporte / flotas", "Industria", "Agro", "Construcción", "Taller", "Otro" |
| 64 | Are campaigns sent from the system or only exported | CRM-11 | Export only: Excel, CSV, "Chats de WhatsApp uno por uno" (`wa.me` links the person opens) and Correo (a `mailto:` with BCC, or the addresses copied when there are too many); no sending in v1 |
| 65 | Activity reminders only in the ERP or also by e-mail | CRM-10 | `crm.reminderChannels` = `['IN_APP']`: a count badge on the CRM menu item and the "Seguimiento" tab, and one toast per person and day; with `EMAIL` the hourly job of the worker also writes a `crm.activity.reminder` outbox event once per due activity |

Decision #53 still holds: credit is a yes/no flag with no amount limit, so HU-CRM-05 is "credit conditions" (flag + default term), not credit limits.

Credit conditions (HU-CRM-05), decided while planning on 24 Nov 2026 and replacing the first proposal of #53 for the CRM:

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| 53 | Credit sales: terms and who defines them | CRM-05, CRM-06, VEN-34 | Credit stays a yes/no flag with no amount limit, now with a **term on the customer**: `Contado`, a number of days (the company's `sales.creditTermDays`, 1 to 365) or "Fecha personalizada" (a limit date, shown "Hasta dd/mm/aaaa"). Management (`crm.credit.approve`) edits it **directly**, with a required "Motivo del cambio", audited with before and after; there is no request or approval flow. The POS proposes the term (the days left until the limit date) and refuses credit when the limit date has passed (`CREDIT_EXPIRED`) |
| — | Credit to a customer with an overdue balance | CRM-05, VEN-34 | Refused by the POS (`CREDIT_OVERDUE`) while `sales.blockCreditWhenOverdue` is `true` (default); the customer can still buy in cash. No per-sale override by Management |
| — | Customers with credit before the CRM | CRM-05 | The migration gives them a 30-day term (they had the flag but no term) |
| — | Quote total that suggests an opportunity | CRM-09 | `crm.opportunitySuggestThreshold` = `1500` (Bs): a quote above it that no opportunity carries shows "Crear oportunidad" |

## Accounting (HU-CON)

Same rule: parameterize in the per-company settings with the default below. Questions added to the Sheet on 2 Dec 2026 while detailing the accounting stories. Answered by the product owner on 2 Dec 2026: a seeded standard Bolivian chart **plus** import of the accountant's chart; scope includes taxes, withholdings, fixed assets and payroll; UFV adjustment optional and off. Legal rates are to be confirmed by the company's accountant (see `docs/accounting/design-notes.md`).

| No. | Question | Stories | Default value meanwhile |
| --- | -------- | ------- | ----------------------- |
| 66 | One entry per POS sale or one summary per day and branch | CON-02 | `accounting.posPostingMode` = `PER_DOCUMENT` (`DAILY_SUMMARY` available) |
| 67 | Perpetual or periodic inventory | CON-02 | Perpetual, weighted average cost (already in Inventory / Purchasing) |
| 68 | Are the cost centers the branches | CON-09, CON-20 | Yes: one cost center per branch, more can be added |
| 69 | Does the monthly close require the VAT period to be closed | CON-06 | No, warning only (`accounting.closeRequiresVatPeriod` = `false`) |
| 70 | What happens to an event dated in a closed month | CON-02, CON-06 | It waits in "En espera"; a person reopens the month or dismisses it |
| 71 | Voucher numbering | CON-11 | Per type and fiscal year, gap-free, assigned when posting (`I-2026-0001`, `E-…`, `T-…`) |
| 72 | Do manual vouchers need approval above an amount | CON-10 | No (`accounting.manualEntryApprovalThreshold` = `null`) |
| 73 | Statement layout of each bank (BNB, BCP, Mercantil Santa Cruz, Unión, BISA, Ganadero, Económico) | CON-17 | Generic Excel/CSV template with column mapping |
| 74 | Payroll rates and minimum wage per year | CON-32, CON-33 | The current ones, as dated settings, validated by the accountant before use |
| 75 | Inflation adjustment (UFV / AITB) | CON-23 | **Answered 2 Dec:** optional, off (`accounting.inflationAdjustment` = `false`, suspended by CTNAC 03/2020) |
| 76 | Payroll inside Accounting or a separate HR module; is it in the contract | CON-31…34 | Inside Accounting as P2 (block I), to be agreed with the client |
