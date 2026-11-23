# Backlog · Purchasing (HU-COM)

Source: Google Sheets "Rodalaser Product Backlog v2" (Backlog sheet, rows HU-COM-01…20), written on 19 Nov 2026 from the Figma design. The Sheet is authoritative; if it changes, re-export this file.
Story text is translated to English; UI strings quoted in "…" stay in Spanish.

## How to use it

- Plan with `/story-plan HU-COM-xx`, build with `/story-build HU-COM-xx`. Several IDs can be planned together as one branch (`/story-plan HU-COM-01 HU-COM-07 HU-COM-08`).
- Design context, proposed data model, state machines and the open design questions: `docs/purchasing/design-notes.md`.
- Open client decisions #55–60 and the defaults used meanwhile: `docs/backlog/decisions.md` (section "Purchasing"). A story that depends on one **parameterizes it in Settings**; it is never hardcoded.
- `CO-xx` screens are the Figma frames of the ERP file `JYULL6jvXiwNP8UVvEF7tl`: page `11 Compras` (155:2) for the design, page `14 Prototipo · Compras` (172:5587) for the prototype, which starts at "Índice · Compras" (172:13725). CO-00 (156:10333) is the scope and flow summary. UI texts come from there, in Spanish.
- Money is always in its own currency (Bs or USD). Lists and totals sum each currency separately ("Bs 6.000 · USD 3.100") and never convert. Only the aging of payables (HU-COM-20) and import costs (HU-COM-04) convert to Bs, with the document's exchange rate.
- Data in the design is DEMO: suppliers PR-001…005, orders OC-0031…0034, receipts RC-0012/13, import IMP-007, payment PG-0009, exchange rate 6,96.

## Status summary (22 Nov 2026)

| Status | Stories |
| ------ | ------- |
| Developed (20) | 01…20: 01, 02, 07, 08, 09, 10 (branch `feat/hu-com-01-02-07-08-09-10`) and 03, 04, 05, 06, 11…20 (branch `feat/hu-com-03-06-11-20`); see "As built" in `docs/purchasing/design-notes.md` |

## Build order

| Block | Stories | Why this order |
| ----- | ------- | -------------- |
| 0 · Foundations | part of the first branch | Prisma models and migrations, state machines, document sequences (`PR-`, `OC-`, `RC-`, `IMP-`, `PG-`), `purchasing.*` settings, permissions, ERP `purchasing` layout with the six tabs |
| A · Suppliers | 01 + 07 + 08 | Everything else points to a supplier; reuses the NIT check of HU-FAC-07/19 |
| B · Purchase orders | 02 + 09 + 10, then 11 + 12 | 11 extends the generic approvals inbox (`ApprovalType.PURCHASE_ORDER`); 12 reuses the PDF and e-mail outbox of invoicing |
| C · Receipts | 03 + 13, then 14 | Stock-heavy: `PURCHASE_RECEIPT` movements and, for 14, a `StockAdjustment` pending approval. Concurrency tests on real Postgres |
| D · Purchase invoices | 05 + 18 + 19 | Writes the existing `purchase_book_entries` (HU-FAC-19 contract) instead of the seed, and opens the payable |
| E · Payables | 06 + 20 | Needs invoices; the payment publishes an outbox event for the future accounting entry |
| F · Imports | 15 + 16, then 04 + 17 | The most open block (decisions #55, #58 and the design questions); 17 changes `Product.cost` (weighted average) |

`a + b` means planned and built together on one branch. C and F touch stock and cost and stay sequential; A, B, D and E touch separate files once the foundations exist.

Related stories in other epics: HU-FAC-19 (purchases VAT book) already reads `purchase_book_entries`; HU-FAC-21 (VAT periods) must lock purchase invoices of a closed period. The accounting entries for receipts, invoices and payments belong to the HU-CON epic and only consume the outbox events defined here.

## Stories

### HU-COM-01 · Suppliers

- **Status:** Developed · **Block:** A
- **Role:** Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-03, CO-03b

**Story:** As Purchasing, I want to register domestic and foreign suppliers, so that I have their tax data and terms.

**Acceptance criteria:**

• Domestic: business name, NIT verified in the SIAT, currency Bs, payment term, address and status
• Foreign: identification "Sin NIT (exterior)" that never generates a VAT credit, currency USD, country of origin and term (e.g. "50 % anticipo")
• The "VISTA PREVIA" panel shows name, NIT or identification, currency, term and balance
• "Guardar y crear otro" saves and leaves the form ready for the next one
• A supplier with purchases is never deleted, only deactivated, to keep the history and the purchases book

### HU-COM-07 · Suppliers

- **Status:** Developed · **Block:** A
- **Role:** Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-01

**Story:** As Purchasing, I want the supplier list with balance and term, so that I quickly find whom to buy from or pay.

**Acceptance criteria:**

• Columns: code, supplier, origin and currency, number of purchases, payable balance and term
• Search by code, name or NIT; filters Origin, Currency and Term ("Condición")
• A supplier with an observed NIT is marked "NIT observado"
• The total sums each currency separately, never converted
• Export and "Nuevo proveedor"

### HU-COM-08 · Suppliers

- **Status:** Developed · **Block:** A
- **Role:** Purchasing / Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-02

**Story:** As Purchasing / Accounting, I want the supplier file, so that I see its tax data, purchases, balance and documents.

**Acceptance criteria:**

• Header with name, status, code, origin, currency and "proveedor desde"; actions "Editar" and "Nueva orden"
• Indicators: purchases of the year, payable balance with next due date, last purchase
• Tax data (used by the purchases book) and purchase terms
• Payable balance split into invoices, credit notes and advances; recent orders with status
• Attached documents to download, and who created and edited the record and verified the NIT
• Tabs "Datos", "Órdenes y facturas" and "Pagos"

### HU-COM-02 · Purchase orders

- **Status:** Developed · **Block:** B
- **Role:** Warehouse / Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-05
- **Open client decisions:** #56, #58

**Story:** As Warehouse / Purchasing, I want to create purchase orders and send them for approval, so that buying is controlled.

**Acceptance criteria:**

• Supplier, currency (Bs or USD), estimated delivery and receiving branch (required); the payment term comes from the supplier
• In USD each line shows the day's exchange rate; in Bs the rate reads "No aplica en bolivianos"
• Lines with product, current stock, quantity and unit cost; the total is computed
• The order gets its number (`OC-xxxx`) when saved as a draft
• "Guardar borrador" or "Enviar a aprobación"

### HU-COM-09 · Purchase orders

- **Status:** Developed · **Block:** B
- **Role:** Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-04, CO-04b

**Story:** As Purchasing, I want the purchase order list with its status, so that I follow every order.

**Acceptance criteria:**

• Columns: number, supplier, date, items, total and status
• Search by number or supplier; filters Supplier, Currency and Status
• The total sums each currency separately
• With no orders, the empty state "Aún no hay órdenes de compra" with "Nueva orden de compra"

### HU-COM-10 · Purchase orders

- **Status:** Developed · **Block:** B
- **Role:** Purchasing / Management · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-06

**Story:** As Purchasing / Management, I want the order detail with its timeline, so that I know which step it is in and what is missing.

**Acceptance criteria:**

• Timeline Borrador → Por aprobar → Aprobada → Enviada al proveedor → Recibida, with dates
• Indicators: total, supplier and currency, term, approval status
• Each line shows quantity, cost, subtotal, current stock and "Normal" or "Bajo mínimo" (from `StockThreshold`)
• Print the order; actions depend on status and permission

### HU-COM-11 · Purchase orders

- **Status:** Developed · **Block:** B
- **Role:** Management · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-07
- **Open client decisions:** #56

**Story:** As Management, I want to approve, query or reject a purchase order, so that I control what is bought.

**Acceptance criteria:**

• The modal shows supplier, total and number of products
• Decision "Aprobar", "Observar" or "Rechazar"; the comment is required to query or reject
• "Observar" sends the order back to draft; "Rechazar" closes it
• Audit of who decided, when and for what amount
• The request shows in the approvals inbox (generic `ApprovalRequest`)

### HU-COM-12 · Purchase orders

- **Status:** Developed · **Block:** B
- **Role:** Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-08

**Story:** As Purchasing, I want to send the approved order to the supplier, so that the supplier prepares it.

**Acceptance criteria:**

• Send by "Correo", "Impresión" or "Correo e impresión"
• The supplier e-mail comes from the supplier file and can be changed
• The order goes as a PDF attachment with the lines and the total in the order's currency
• The order moves to "Enviada al proveedor"; for a foreign supplier its import file is opened (HU-COM-15)

### HU-COM-03 · Receipts

- **Status:** Developed · **Block:** C
- **Role:** Warehouse · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-10, CO-12
- **Open client decisions:** #57

**Story:** As Warehouse, I want to register the goods received at a branch, so that they enter stock with any differences.

**Acceptance criteria:**

• Starts from a sent order; the destination branch is the order's
• Confirm piece by piece: ordered, received and difference per line
• When everything matches: "Todo coincide con la orden"
• Confirming adds the received quantity to the branch stock and the kardex records the entry (`PURCHASE_RECEIPT`)
• The confirmed receipt (`RC-xxxx`) offers "Ver kardex" and "Registrar factura de compra"

### HU-COM-13 · Receipts

- **Status:** Developed · **Block:** C
- **Role:** Warehouse · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-09

**Story:** As Warehouse, I want the receipt list, so that I know what arrived and what is pending.

**Acceptance criteria:**

• Columns: number, supplier and order, date, items, value and status ("Parcial" or "Confirmada")
• Search by number, supplier or order; filters Supplier, Branch and Status
• The total sums each currency separately
• "Nueva recepción" starts from a sent order

### HU-COM-14 · Receipts

- **Status:** Developed · **Block:** C
- **Role:** Warehouse / Management · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-11
- **Open client decisions:** #57

**Story:** As Warehouse, I want to register a receipt with differences, so that what did not arrive never enters stock.

**Acceptance criteria:**

• Difference per line = received − ordered; the banner gives the total pieces of difference
• Confirming credits only what was received
• The difference becomes a stock adjustment pending approval
• The order stays partially received while pieces are missing

### HU-COM-15 · Imports

- **Status:** Developed · **Block:** F
- **Role:** Purchasing / Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-13

**Story:** As Purchasing, I want the list of import files, so that I follow every foreign purchase until its final cost.

**Acceptance criteria:**

• An order to a foreign supplier opens a file (`IMP-xxx`)
• Columns: file, supplier, date, order, FOB and status
• Search by file or order; filters Supplier, Status and Period
• The total sums the FOB in its currency

### HU-COM-16 · Imports

- **Status:** Developed · **Block:** F
- **Role:** Purchasing · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-14

**Story:** As Purchasing, I want the import file detail, so that I know which stage the goods are in.

**Acceptance criteria:**

• Timeline Orden enviada → Embarcado → En aduana (DUI pendiente) → Recibido → Cerrado
• Indicators: FOB, supplier and currency, exchange rate, cost status
• Products with quantity, unit and total FOB, received and status ("Recibido" or "En aduana")
• Actions "Registrar costos", "Imprimir" and "Cancelar expediente"

### HU-COM-04 · Imports

- **Status:** Developed · **Block:** F
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-15
- **Open client decisions:** #55, #58

**Story:** As Accounting, I want to record the import costs of a file, so that I know the real imported cost.

**Acceptance criteria:**

• File data: exchange rate, DUI and customs agent (required)
• Each cost has a type (FOB, freight, insurance, duty, agent, local), concept, currency, amount and rate; Bs costs use rate 1,00
• Computed: amount in Bs per cost, total cost, and expenses to apportion with their % over FOB
• "Guardar costos" or "Calcular prorrateo"

### HU-COM-17 · Imports

- **Status:** Developed · **Block:** F
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-16, CO-17
- **Open client decisions:** #55

**Story:** As Accounting, I want to apportion the expenses to each product's cost and confirm the import, so that the average cost is updated.

**Acceptance criteria:**

• Apportion by FOB value, weight or quantity, to all products or only the received ones; the receiving branch is required
• Shows the factor and, per product, unit FOB, expenses and final cost
• Warns how the weighted average cost changes with the current stock
• On confirm, "Actualizar costo promedio" or "Mantener costo actual", with an optional comment
• Confirmation cannot be undone: corrections go through an adjustment

### HU-COM-05 · Purchase invoices

- **Status:** Developed · **Block:** D
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-19

**Story:** As Accounting, I want to register purchase invoices, so that they feed the purchases book and the payables.

**Acceptance criteria:**

• Supplier, invoice number and date (required), linked order and receipt, currency
• "Con crédito fiscal" computes the 13 % included in the total
• Registering writes the entry of the purchases book (`purchase_book_entries`, HU-FAC-19) with its credit
• Opens the payable with due date = invoice date + supplier term
• "Guardar borrador" or "Registrar factura"

### HU-COM-18 · Purchase invoices

- **Status:** Developed · **Block:** D
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-18

**Story:** As Accounting, I want the purchase invoice list, so that I check what was registered per period.

**Acceptance criteria:**

• Columns: invoice number, supplier, date, order, total and status ("Registrada" or "Observada")
• Search by number or supplier; filters Supplier, Period and Status
• The total says how many invoices are observed
• Export and "Registrar factura"

### HU-COM-19 · Purchase invoices

- **Status:** Developed · **Block:** D
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-20

**Story:** As Accounting, I want to register an invoice from a supplier with an observed NIT, so that the record is kept without taking an undue credit.

**Acceptance criteria:**

• With an observed NIT the screen warns and the invoice goes "Sin crédito fiscal" (credit Bs 0,00)
• It can still be saved, stays "Observada" and can be paid
• "Corregir NIT" opens the NIT check, as in the purchases book (FS-38)
• An invoice may have no linked order

### HU-COM-06 · Payables

- **Status:** Developed · **Block:** E
- **Role:** Accounting · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-22, CO-23
- **Open client decisions:** #59

**Story:** As Accounting, I want to schedule and register payments to suppliers, so that due dates are met.

**Acceptance criteria:**

• Supplier, documents to pay, payment date and payment account (required), reference and method ("Transferencia" or "Cheque")
• The payment currency is the document's
• A scheduled payment ("Programado") does not lower the balance
• Registering the payment (`PG-xxxx`, "Pagado") lowers the supplier balance and publishes the event for the accounting entry

### HU-COM-20 · Payables

- **Status:** Developed · **Block:** E
- **Role:** Accounting / Management · **Priority:** Must · **Delivery:** Wave 2
- **Screens:** CO-21, CO-24
- **Open client decisions:** #58, #60

**Story:** As Accounting / Management, I want the due dates and each supplier's statement, so that I plan payments.

**Acceptance criteria:**

• Aging in buckets 0–30, 31–60, 61–90 and over 90 days, consolidated in Bs with the exchange rate
• Documents with due date, days, balance and status ("Vigente", "Por vencer", "Vencida")
• Search by document or supplier; filters Supplier, Currency and Status
• Supplier statement with invoices and payments, their status ("Vigente", "Pagada", "Aplicado") and the open balance
• Export and "Registrar pago" on both screens
