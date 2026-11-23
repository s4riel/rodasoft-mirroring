# Purchasing design notes (HU-COM)

Written on 19 Nov 2026 from the Figma design (file `JYULL6jvXiwNP8UVvEF7tl`, page `11 Compras`, frames CO-00…CO-24, CO-03b, CO-04b). Nothing is built yet: the model and machines below are the **proposal** each `/story-plan` starts from, not a decision. Stories: `docs/backlog/purchasing.md`. Open client decisions: #55–60 in `docs/backlog/decisions.md`.

## Flow (CO-00)

```
Proveedor (CO-01…03) → Orden de compra (CO-04…08) → Aprobación (Gerencia) → Recepción (CO-09…12) → Factura de compra (CO-18…20) → Cuenta por pagar (CO-21…24)

Foreign supplier (USD): Orden → Expediente de importación (CO-13…17) → costs and apportionment → weighted average cost
```

ERP: one module `purchasing`, route `/purchasing`, six tabs in this order: "Proveedores", "Órdenes de compra", "Recepción", "Importaciones", "Facturas de compra", "Cuentas por pagar". API module `apps/api/src/modules/purchasing`, permissions `purchasing.*` (e.g. `purchasing.suppliers.manage`, `purchasing.orders.create`, `purchasing.orders.approve`, `purchasing.receipts.confirm`, `purchasing.imports.manage`, `purchasing.invoices.register`, `purchasing.payments.register`).

## Proposed data model

All business tables carry `company_id` and go into `TENANT_MODELS`. Money is `Decimal` (14,2; unit costs 14,4 like `Product.cost`). Every money document stores `currency` (`BOB` | `USD`) and `exchangeRate` (Decimal 10,4; `1` for Bs) as of the document date, so totals never depend on today's rate.

| Model (table) | Key fields | Notes |
| --- | --- | --- |
| `Supplier` (`suppliers`) | `code` (`PR-001`), `name`, `origin` (`DOMESTIC`/`FOREIGN`), `nit?`, `nitStatus` (`VERIFIED`/`OBSERVED`/`NOT_APPLICABLE`), `countryId?`, `currency`, `paymentTermDays`, `advancePercent?`, `address`, `phone`, `email`, `contactName`, `categories[]`, `status` (`RecordStatus`) | Never deleted once it has documents (CO-03 banner). Foreign → `nit` null, `nitStatus = NOT_APPLICABLE`, no VAT credit |
| `SupplierDocument` (`supplier_documents`) | `supplierId`, `kind`, `fileUrl`, `sizeBytes` | CO-02 "Documentos" (contract PDF); Cloudinary like product photos |
| `PurchaseOrder` (`purchase_orders`) | `number` (`OC-0034`), `supplierId`, `branchId` (receiving), `warehouseId`, `currency`, `exchangeRate`, `paymentTermDays`, `expectedAt`, `sendVia` (`EMAIL`/`PRINT`/`BOTH`), `status`, `total` | Number assigned at draft (CO-05 subtitle) |
| `PurchaseOrderItem` | `productId`, `quantity`, `unitCost`, `subtotal`, `receivedQuantity` | `receivedQuantity` is the whole quantity once the one receipt of the order is confirmed |
| `GoodsReceipt` (`goods_receipts`) | `number` (`RC-0012`), `purchaseOrderId`, `importFileId?`, `warehouseId`, `status`, `confirmedAt` | Destination comes from the order |
| `GoodsReceiptItem` | `orderItemId`, `ordered`, `received`, `difference` | Shortfall → `StockAdjustment` |
| `ImportFile` (`import_files`) | `number` (`IMP-007`), `purchaseOrderId`, `supplierId`, `status`, `exchangeRate`, `dui?`, `customsAgentId?`, `apportionmentBasis`, `apportionmentScope`, `factor`, `confirmedAt` | Opened when an order to a foreign supplier is sent |
| `ImportCost` (`import_costs`) | `importFileId`, `type` (`FOB`/`FREIGHT`/`INSURANCE`/`DUTY`/`CUSTOMS_AGENT`/`LOCAL`), `concept`, `currency`, `amount`, `exchangeRate`, `amountBob` | `amountBob = amount × rate`; FOB is the base, the rest are the expenses |
| `ImportFileItem` | `productId`, `quantity`, `fobUnit`, `weightKg?`, `expenses`, `finalUnitCost` | Snapshot of the apportionment at confirmation |
| `PurchaseInvoice` (`purchase_invoices`) | `supplierId`, `invoiceNumber`, `authorizationCode`, `date`, `purchaseOrderId?`, `goodsReceiptId?`, `currency`, `exchangeRate`, `total`, `withVatCredit`, `vatCredit`, `status`, `dueDate` | Writes one `PurchaseBookEntry` (see below) |
| `SupplierPayment` (`supplier_payments`) | `number` (`PG-0009`), `supplierId`, `date`, `currency`, `bankAccount`, `method` (`TRANSFER`/`CHEQUE`), `reference`, `status` | |
| `SupplierPaymentAllocation` | `paymentId`, `invoiceId`, `amount` | Lets one payment cover several documents and partial amounts (decision #59) |

Sequences: `nextDocumentNumber` with keys `PR`, `OC`, `RC`, `IMP`, `PG` (formats as in the design: `PR-001`, `OC-0034`, `RC-0012`, `IMP-007`, `PG-0009`).

Payable balance of an invoice = `total − Σ allocations of PAID payments`. Supplier balance (CO-02) = open invoices − credit notes − advances. Credit notes and advances from suppliers are not designed yet: the balance card shows them at Bs 0,00.

## State machines (to add to `libs/domain/src/lib/state-machine.ts`)

Names avoid the existing `paymentMachine` (sales) and `invoiceMachine` (SIAT).

```
purchaseOrderMachine
DRAFT --submit--> PENDING_APPROVAL --approve--> APPROVED --send--> SENT --receivePartial--> PARTIALLY_RECEIVED --receiveAll--> RECEIVED --invoice--> INVOICED
                    |  query --> DRAFT                       |  (foreign) --> IN_IMPORT --close--> RECEIVED
                    |  reject --> REJECTED                   DRAFT/APPROVED --cancel--> CANCELLED

goodsReceiptMachine      DRAFT --confirm--> CONFIRMED ; DRAFT --confirmPartial--> PARTIAL --confirm--> CONFIRMED
importFileMachine        ORDERED --ship--> SHIPPED --arrive--> IN_CUSTOMS --receive--> RECEIVED --confirmCosts--> CLOSED ; any open --cancel--> CANCELLED
purchaseInvoiceMachine   DRAFT --register--> REGISTERED | OBSERVED (supplier NIT observed) ; OBSERVED --fixNit--> REGISTERED ; REGISTERED/OBSERVED --void--> VOIDED
supplierPaymentMachine   DRAFT --schedule--> SCHEDULED --pay--> PAID ; DRAFT --pay--> PAID ; SCHEDULED --cancel--> CANCELLED
```

UI labels: Borrador, Por aprobar, Aprobada, Enviada al proveedor, Parcialmente recibida, Recibida, Facturada, En importación, Rechazada, Anulada · Parcial, Confirmada · Orden enviada, Embarcado, En aduana, Recibido, Cerrado · Registrada, Observada · Programado, Pagado. Payable status is derived, not stored: "Vigente", "Por vencer" (due within `purchasing.dueSoonDays`), "Vencida", "Pagada".

Every transition is audited with `AuditService`; approve and reject also go through the generic `ApprovalRequest` (`approvalRequestMachine`).

## Integration with what exists

- **Stock (HU-COM-03, 14):** confirming a receipt writes `StockMovement` of type `PURCHASE_RECEIPT` (already in the enum) through the movements service, in the same transaction as the receipt, with row locks on `StockLevel` (same rules as transfers). A shortfall creates a `StockAdjustment` in `PENDING_APPROVAL` with `SHORTAGE` lines; add `PURCHASE_RECEIPT` to `StockAdjustmentSource`. Approving a shortage only writes it off (no stock in), exactly like the transfer case.
- **Cost (HU-COM-17):** `Product.cost` is the weighted average: `(stock × cost + qty × finalUnitCost) / (stock + qty)`, computed with the stock at confirmation time and only when "Actualizar costo promedio" is chosen. Visible only with `inventory.costs.view`. Domestic receipts update the average with the order's unit cost (proposal; to confirm in the plan of HU-COM-03).
- **Approvals (HU-COM-11):** new `ApprovalType.PURCHASE_ORDER`; the request carries the order total. Threshold `purchasing.approvalThreshold` (decision #56): orders below it skip approval.
- **Purchases VAT book (HU-COM-05, 19):** `purchase_book_entries` (HU-FAC-19) is the contract. Registering an invoice inserts the entry with `source = 'PURCHASE_INVOICE'`, `period` = La Paz month of the date, `vatCredit` = 13 % of the total when "Con crédito fiscal", else 0, and `status = OBSERVED` when the supplier NIT is observed. A closed VAT period (HU-FAC-21) blocks registering or voiding invoices dated in it. The seed rows stay `SEED`.
- **NIT check (HU-COM-01, 19):** reuse the NIT verification of HU-FAC-07 / FS-38 (`SiatGateway`); "Corregir NIT" verifies again and moves the invoice and its book entry from observed to valid.
- **Outbox:** `purchase-order.send` (PDF + e-mail, reusing the pdfkit and mail setup of invoicing), `goods-receipt.confirmed`, `purchase-invoice.registered`, `supplier-payment.paid`. The last three are consumed later by accounting (HU-CON) for the journal entries.
- **Approvals inbox, minimum stock:** "Bajo mínimo" in CO-06 reads `StockThreshold` of the receiving branch.

## Rules shown by the design

- Totals per currency, never converted (CO-01, 04, 09, 13, 21 tables). Only the aging card (CO-21) converts USD to Bs, with the document's rate.
- Order term defaults to the supplier's ("30 días (del proveedor)"); due date = invoice date + term (13/10 + 30 → 12/11).
- Import costs: total = FOB in Bs + expenses; factor = expenses ÷ apportionment base (CO-15: Bs 10.347,32 ÷ Bs 43.152,00 = 23,98 %); final unit cost = FOB unit × (1 + factor) when apportioning by FOB.
- VAT credit is 13 % of the invoice total (VAT included): Bs 4.800 → Bs 624.
- Confirming an import cannot be undone; corrections go through an adjustment (CO-17).

## Open design questions (to raise with the designer)

1. CO-11 and CO-14 show different quantities for the same IMP-007 / OC-0032 lines (12/6/4 vs 100/60/40), and CO-09 says RC-0013 has 7 items while CO-11 lists 12.
2. CO-17 says confirming the import updates "el stock de Huayna Kapac", but the receipts already added the stock. Proposal: the import confirmation only revalues cost; stock comes only from receipts.
3. CO-17 updates "4 productos" while the file has 12 (only the visible page?).
4. CO-05 and CO-15 have no controls to add, edit or remove lines; CO-15's "Método de prorrateo" is a text field while CO-16 uses chips.
5. "Enviada a Gerencia" and "Por aprobar" look like the same state in the CO-06 timeline; "Aprobada" is not a step. CO-06's single "Aprobar y enviar" vs the two modals CO-07 and CO-08. CO-08 still shows the approval footer behind the modal.
6. The "Recibido" column in CO-10/11 has no input styling, and the meaning of the row checkboxes is unclear; CO-12 (read only) still shows them and has no status badge. Excess and damaged goods are not designed.
7. CO-03 lacks phone, e-mail, contact and category, which CO-02 shows; "Dirección" is drawn as a dropdown. CO-03b's preview shows a balance (USD 3.100,00) on a supplier being created.
8. CO-01 puts "NIT observado" in the "Condición" (term) column.
9. Row ⋮ menus are not drawn in any list; there is no "Vencida" status in CO-21; the "Por vencer" threshold is not given.
10. Form breadcrumbs skip "Compras" ("Inicio / Recepción / …"); CO-13 repeats "Importaciones".
11. CO-08 says the PDF carries the total "en bolivianos"; for a USD order the proposal is the order's currency.
12. No supplier credit notes or advances flow is designed, though CO-02 shows both lines.


## As built · HU-COM-01, 02, 07, 08, 09, 10 (branch `feat/hu-com-01-02-07-08-09-10`)

Blocks 0, A and the first half of B: the foundations, the suppliers and the purchase orders up to "Por aprobar". Approving, observing and rejecting an order is HU-COM-11; sending it to the supplier is HU-COM-12.

**Model** (migration `20261119192117_purchasing_suppliers_orders`): `suppliers`, `supplier_documents`, `purchase_orders`, `purchase_order_items`, the enums `Currency`, `SupplierOrigin`, `SupplierNitStatus`, `SupplierDocumentKind`, `PurchaseOrderStatus`, and `ApprovalType.PURCHASE_ORDER`. The NIT is unique per company through the plain `(company_id, nit)` index: Postgres allows several nulls, so foreign suppliers (no NIT) do not collide. All four tables are in `TENANT_MODELS`. Sequences: `SUPPLIER` (`PR-001`, 3 digits) and `PURCHASE_ORDER` (`OC-0034`, 4 digits) in `document_sequences`.

**Domain** (`libs/domain`): `purchaseOrderMachine` with every event of the design (only `submit`, `approve` of the auto-approval and `cancel` are driven yet), `purchasing.ts` (numbering, `supplierTermLabel`, `validateSupplierInput`, `purchaseOrderTotals`, `requiresApproval`, `purchaseOrderTimeline`, the API contracts), `sumByCurrency` and `formatCurrencyTotals` in `money.ts`, settings `purchasing.approvalThreshold` and `purchasing.usdExchangeRate`, permissions `purchasing.suppliers.view` and `purchasing.orders.view` (Warehouse also gets `orders.create`; Accounting only reads).

**API** (`apps/api/src/modules/purchasing`): `/api/v1/purchasing/suppliers` (list, `countries`, `export`, `verify-nit`, create, detail, patch, `:id/verify-nit`, deactivate, reactivate, delete, documents) and `/api/v1/purchasing/orders` (list, `context`, `product-search`, detail, create, patch, `submit`, `cancel`). Every change is audited in its transaction; order commands lock the row (`FOR UPDATE`) and accept `expectedUpdatedAt` (`PURCHASE_ORDER_MODIFIED`). Errors: `SUPPLIER_*`, `PURCHASE_ORDER_*`, `BRANCH_NOT_ALLOWED`, `PURCHASE_WAREHOUSE_NOT_FOUND`, `INVALID_TRANSITION`.

**Where it differs from the proposal above**
- A supplier document is served by `GET suppliers/:id/documents/:documentId/file` (permission `purchasing.suppliers.view`), not by widening the inventory `files/:kind/:file` route: that one only needs `inventory.products.view` and would hand contracts to everyone who sees products.
- The form of a foreign supplier takes its country from `GET suppliers/countries` (the company's own `countries`, the list the brands use). A company without countries cannot create a foreign supplier until one exists.
- The supplier's currency follows its origin (domestic Bs, foreign USD). The currency of an **order** is chosen in the form (default the supplier's), as the story says.
- "Número de compras" counts the orders that are not cancelled or rejected; the balance, next due date, credit notes and advances are `0.00` until HU-COM-05 and HU-COM-06. The totals row of the supplier list adds those balances per currency.
- The year of "Compras del año" is the La Paz year, per currency.
- The approvals inbox of the sales ignores `PURCHASE_ORDER` requests (it narrows the rows to its own types); HU-COM-11 adds its group.
- The SIAT is asked outside the transaction; if it does not answer the supplier is saved `OBSERVED` and verified later from its file ("Verificar de nuevo").
- Design gaps resolved by proposal (questions 4, 5, 7 and 8 above): phone, e-mail, contact and categories are optional in CO-03; "NIT observado" is a pill under the name; CO-05 has add and remove controls; the timeline follows the story and shows `Aprobada`.

**Not built:** the supplier "Pagos" tab (empty state until HU-COM-06), invoices in "Órdenes y facturas" (HU-COM-05), a stored copy of the company name on the printed order, and removing a supplier document file from the storage (the row goes, the stored file stays: the storage port has no delete).


## As built · HU-COM-03, 04, 05, 06, 11…20 (branch `feat/hu-com-03-06-11-20`)

The rest of the purchasing flow, built in five phases on one branch, each with its migration: **B** deciding and sending an order, **C** goods receipts, **D** purchase invoices, **E** payments and payables, **F** import files.

**Model** (migrations `…_purchasing_order_decisions`, `…_goods_receipts`, `…_invoices`, `…_payments`, `…_imports`): `purchase_orders` gets `rejected_at`, `send_via`, `sent_to_email`; new tables `goods_receipts`, `goods_receipt_items`, `purchase_invoices`, `payment_accounts`, `supplier_payments`, `supplier_payment_allocations`, `import_files`, `import_file_items`, `import_costs`; `purchase_book_entries.purchase_invoice_id`; `stock_adjustments.goods_receipt_id` and the source `PURCHASE_RECEIPT`. All are in `TENANT_MODELS`. Sequences `GOODS_RECEIPT` (`RC-0012`), `IMPORT_FILE` (`IMP-007`), `SUPPLIER_PAYMENT` (`PG-0009`).

**Domain**: `purchasing-receipts.ts`, `purchasing-invoices.ts`, `purchasing-payables.ts`, `purchasing-imports.ts` (instead of growing `purchasing.ts`) and the machines `goodsReceiptMachine`, `purchaseInvoiceMachine`, `supplierPaymentMachine`, `importFileMachine`. `purchaseOrderMachine` gets `cancelImport` (`IN_IMPORT → CANCELLED`).

**Decisions of the build**
- **Stock of imported goods** enters only through receipts against the order while it is `IN_IMPORT`, at the provisional cost FOB × rate; the average is not touched. Confirming the file revalues the average with the received pieces counted once at the final cost (`importAverageCost`) and moves no stock.
- **Domestic receipts** update `Product.cost` with the weighted average (`purchasing.updateCostOnReceipt`).
- **Balances are derived**: invoice total less the PAID allocations. A scheduled payment lowers nothing. The supplier list and file read the same figure.
- **Aging** counts the age of the document (today − invoice date) in four buckets, in Bs with each document's rate. The status (Vigente / Por vencer / Vencida / Pagada) follows the due date. To confirm with the client whether CO-21 meant days overdue.
- **Observed NIT**: the invoice is `OBSERVED`, its credit and its book entry credit are 0 until the NIT is fixed; fixing it (from the invoice or from the VAT book) registers it and gives the credit that was asked for. A foreign supplier writes no book entry.
- **"Solo los recibidos"** with a file that is not fully received closes the file and the order; the pieces still pending can no longer be received.
- **Lock order**: advisory numbering lock → import file row → order row → products by id. Payments lock their invoices `FOR UPDATE` sorted by id.
- **All or nothing (decision #57):** there are no partial receipts. One receipt brings every piece of the order or is refused, so `PARTIALLY_RECEIVED`, the receipt status `PARTIAL`, the shortfall adjustment (`StockAdjustment.goodsReceiptId`, `createFromGoodsReceipt`) and the `RECEIVED_ONLY` scope of an import confirmation stay in the model but nothing reaches them; they can be removed in a later cleanup.
- Payment accounts are seeded; the Settings screen to manage them comes later.

**Where it differs from the plan**: `features/invoicing/file-download.ts` was not moved to `core/` (it is another module's file); purchasing imports it from there, as the suppliers page already did.

**Not built**: voiding an invoice, credit notes and advances of suppliers, the accounting entries that consume the `goods-receipt.confirmed`, `purchase-invoice.registered`, `supplier-payment.paid` and `import-file.confirmed` events.
