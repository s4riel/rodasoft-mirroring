# Store · Block S5a · Web orders: API and ERP

Master plan: `00-master-plan.md`. Stories: HU-TIE-01, HU-TIE-05 and the API side of HU-WEB-10, HU-WEB-11, HU-WEB-20 (`docs/backlog/store.md`).
The storefront screens (cart, checkout, confirmation) are a later block that uses this API.

## Scope

- Public API: quote a cart, create an order, read it, upload the payment receipt, serve the payment QR image.
- ERP: web orders inbox and detail with receipt viewer and payment confirmation; shipping zones, pickup points and payment settings; dashboard task.
- Out of scope: cart and checkout screens (`apps/web`), card payments, customer e-mails, payment reconciliation (HU-TIE-03), invoicing of the shipping cost (see Risks).

## Data model

Reuse `SalesOrder`; no parallel order system.

- `SaleOrigin` gains `WEB`. `SalesOrder.origin` (default `ORDER`); `SalesOrder.createdById` becomes nullable (a web order has no user).
- `web_orders` (1:1 with `sales_orders`): access token, idempotency key + request hash, payment status and method, fulfilment (pickup branch or zone, address, shipping cost), contact, billing data for the invoice, expiry, receipt file, review data.
- `shipping_zones`: name, city, cost (`NULL` = "a coordinar"), note, active, order.
- `store_pickup_points`: branch enabled for the store, instructions, opening hours.
- `store_payment_settings` (one per company): bank, holder, account, document, instructions, QR image, methods on/off, hours before an unpaid order expires (default 24).

`Sale.origin` of a web order stays `ORDER`, so accounting books it to receivables as any order dispatch; the web origin is on the order.

## States

`webPaymentMachine` (`libs/domain`), separate from `salesOrderMachine` (which is about dispatch):

```
AWAITING_PROOF ─submit→ IN_REVIEW ─confirm→ CONFIRMED
IN_REVIEW ─submit→ IN_REVIEW          (replace the receipt)
IN_REVIEW ─reject→ REJECTED ─submit→ IN_REVIEW
AWAITING_PROOF | REJECTED ─expire→ EXPIRED
any open or CONFIRMED ─cancel→ CANCELLED
```

- Create: order `OPEN`, stock reserved in one store warehouse, payment `AWAITING_PROOF`.
- Reject: the reservation is released; a new receipt reserves it again (or answers `INSUFFICIENT_STOCK`).
- Expire: the order is cancelled and the reservation released. An order `IN_REVIEW` never expires.
- Confirm: only then can the existing flow dispatch and invoice; the invoice uses the billing data typed at checkout.
- Cancelling the order in Ventas → Pedidos cancels the web payment too.

## API

Public, `@Public()`, tenant by host or `X-Company`, throttled per IP. Money is a decimal string.

| Method and path | Limit/min | Notes |
|---|---|---|
| `POST /store/checkout/quote` | 60 | `{ items: [{ productId, quantity }], pickupBranchId? }` → priced lines, totals, pickup points, zones, methods |
| `POST /store/orders` | 10 | header `Idempotency-Key` (16–100 chars) → `201 { token, order }` |
| `GET /store/orders/:code` | 60 | header `X-Order-Token` |
| `POST /store/orders/:code/payment-proof` | 10 | header `X-Order-Token`, multipart `file` (JPG, PNG, WEBP, PDF; ≤ 5 MB) |
| `GET /store/payment-qr` | 60 | the QR image of the company |

```jsonc
// POST /api/v1/store/orders
{
  "items": [{ "productId": "…", "quantity": 2 }],
  "fulfillment": { "type": "DELIVERY", "zoneId": "…", "address": "Av. Blanco Galindo km 4", "reference": "Portón azul" },
  "contact": { "name": "Juan Pérez", "phone": "70712345", "email": "juan@example.com" },
  "billing": { "documentType": 5, "documentNumber": "1023456027", "name": "Juan Pérez" },
  "paymentMethod": "TRANSFER",
  "expectedTotal": "120.00"   // optional: 409 PRICE_CHANGED when the server total differs
}
// 201
{ "token": "…", "order": { "code": "PED-000012", "paymentStatus": "AWAITING_PROOF", "total": "120.00", "…": "" } }
```

ERP (JWT + `X-Company`): `store/admin/orders` (`store.orders.manage`): list, detail, `proof`, `confirm-payment`, `reject-payment`.
`store/admin/shipping-zones`, `store/admin/pickup-points`, `store/admin/payment-settings` (`store.settings.manage`, new).

`GET store/admin/payment-settings/qr` serves the uploaded QR to Management, also while the method is off.

## ERP screens

`/store/orders` (inbox and detail with the receipt viewer), `/store/delivery` (zones, pickup points), `/store/payment` (bank account, QR, expiry). The sales orders list has a "Pedidos web" channel filter and a web order's detail links to its payment.

Notifications to Sales are outbox events (`store.order.*`) that the worker acknowledges; no e-mail or in-app alert is sent yet. The dashboard shows the receipts waiting for review.

## Security

- The server prices everything from the database; the DTOs refuse unknown fields, so a client price is a `400`.
- Only published, active products; the check is one function (`canBeSoldOnline`).
- The token is 256 random bits, compared in constant time, sent in a header (never logged). A wrong token and an unknown code answer the same `404`.
- A guest is linked to a customer by document only, never by phone or name (that would let anyone attach orders to a customer they know). An existing customer is never modified or returned; the order keeps what was typed.
- At most 3 unpaid orders per customer, to limit stock hoarding.
- Receipts are stored under a random name and served only through the ERP endpoint; on Cloudinary they are `authenticated` assets.
- Idempotency: an advisory lock on (company, key), a unique index, and the request hash (`409` on reuse with another body).

## Tests

Integration on real Postgres: idempotency under concurrency, tampered prices, two buyers of the last unit, release on rejection, expiry and cancellation, token access, other company's order, dispatch blocked before payment, guest does not overwrite a customer.
Unit: machine, totals, rules. ERP component specs for the new pages.

## Risks and limitations

- **Shipping is not on the SIAT invoice.** The invoice is made of product lines; charging shipping needs a homologated service line (accountant and client decision). The ERP shows the amount apart.
- Stock split between warehouses is accepted and gathered with transfers since block S4 (`S4-cart.md`); the quote and the order views carry `gatheredFromBranches`.
- The bank money is not booked automatically (HU-TIE-03).
- `authenticated` delivery on Cloudinary cannot be verified without an account.
