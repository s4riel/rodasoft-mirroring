# Store · Block S4 · Cart and orders gathered from several branches

Stories: HU-WEB-09 (cart), HU-TIE-01 and the API side of HU-WEB-10 (orders gathered from several branches).
Decision of 23 Dec 2026: when no single branch holds a whole **web** order, the store accepts it and the company gathers
the goods. It replaces decision 13 (`docs/backlog/decisions.md`) for web orders only; counter orders keep it.

## A · One order, several warehouses

**Allocation** (`libs/domain/order-allocation.ts`, pure).

- **Pickup at a branch with an active store warehouse:** the order is gathered there, even when a warehouse of another branch
  holds everything. It takes what the branch has and the rest comes from as few other warehouses as possible.
- **Delivery, or a pickup branch without a store warehouse** (`needsTransfer` in the ERP): one warehouse that holds everything
  wins; otherwise the one covering most units gathers and the rest comes from as few others as possible.

Ties go by main warehouse and code. Refused only when the total across store warehouses is short.

**Data.** `SalesOrder.warehouseId` stays the gathering warehouse and `SalesOrderItem.reservedQuantity` keeps meaning
"reserved in that warehouse" (plus what already left). New:

- `sales_order_allocations` (order, line, warehouse, quantity): units reserved for the order in **other** warehouses.
- `transfers.sales_order_id` and `transfer_items.claimed_quantity`: what a transfer carries for an order.

An order with no rows behaves exactly as before, and dispatch is blocked by the existing rule (nothing beyond what is
reserved in the order's warehouse leaves).

**Locks.** Order row → transfer row → products by id → levels by warehouse id. Creation allocates again after locking the
products, so two concurrent orders cannot take the same units.

| Path | Effect on the reservation |
|---|---|
| Create, new receipt after a rejection | allocate; reserve in every warehouse in one transaction |
| Reject, expire, cancel | release the order's warehouse and every row; cancel its draft transfers |
| Send a linked transfer | the reservation at the origin is consumed and becomes the line's claim in transit |
| Receive | the first received units of a claim are reserved in the gathering warehouse |
| Close short | the missing units are looked for again in any store warehouse; what is nowhere shows as missing |
| Cancel a sent linked transfer | the units return and are reserved at the origin again |
| Order already cancelled | pieces arrive as free stock |

**ERP.** The web order detail shows per line what is ready, on the way, in other branches and missing, lists the linked
transfers, creates the drafts (one per origin; `store.orders.manage` + `inventory.transfers.create`, origin branch
operable) and can look for missing stock again. The sales order explains why it cannot be dispatched yet.

**Public API.** The quote takes an optional `pickupBranchId` (validated as in the order; block S5 sends it) and marks a line available when the total covers it, says how many units there are when it does not,
and whether the order would be gathered. The public order view carries the same flag. No warehouse data.

## B · Cart (`apps/web`)

- `CartStore` (NgRx SignalStore): product id, quantity and what draws a line before the first answer, versioned in
  `localStorage`, safe on the server and with broken or blocked storage, synced between tabs. Money always from the quote.
- `CartActions` stays the single entry: adds, flies to the cart icon and opens the mini cart.
- New in `libs/ui`: `rs-cart-line`, `rs-mini-cart`. Counter in the header and the mobile bar.
- `/carrito`: lines, undo, summary, notices (price changed, less stock, not for sale, network), gathering note, empty state.
- Checkout does not exist yet: the main action finishes by WhatsApp. S5 connects in `apps/web/src/app/cart/checkout-link.ts`.

## Open points

- The order belongs to the branch of the gathering warehouse (the pickup branch), so that branch numbers it, gets it in its
  inbox and dispatches it.
- Until S5 sends `pickupBranchId`, the cart's gathering notice is computed without a pickup branch: it can stay silent for an
  order that a branch would later have to receive from another one.
- A draft transfer is cancelled with its order; one already sent arrives as free stock.
- Home delivery still waits for the whole order: there is no partial shipment of a web order unless Ventas allows partial dispatch.

