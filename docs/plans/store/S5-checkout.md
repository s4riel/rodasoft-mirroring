# Store · Block S5 · Checkout screens

Stories: HU-WEB-10, HU-WEB-11, HU-WEB-20. API: `S5a-web-orders.md` (not rebuilt here). Cart: `S4-cart.md`.

## Screens (`apps/web`, both client-rendered, `noindex`, lazy)

- **`/checkout`**: three steps (Tus datos, Entrega, Pago) with the order summary always at hand (side panel from `lg`,
  collapsible below). Only what the quote returns is offered. Empty cart → workshop empty state. No payment method or no way to
  deliver → WhatsApp.
- **`/pedido/:code`**: amount, deadline, bank data or QR, receipt upload, one state per `paymentStatus`, the progress of the
  goods and the full summary.
- **Cart**: the main button is "Continuar con la compra"; WhatsApp stays as the second way, and the only one while the
  company has no payment method set up.

## Rules that matter

- **Money** is the server's. `expectedTotal` is **goods plus shipping** (`webOrderTotals().payable`), so the screen adds the
  zone cost to the quote's total with `Decimal`. A cost of `null` is "a coordinar" and adds nothing.
- **One order per purchase.** The `Idempotency-Key` and the exact body are kept in `sessionStorage` (`rs-checkout-attempt`)
  from before the request is sent until the server gives a definitive answer. While the outcome is unknown (network, 5xx,
  timeout) the form is locked and the only action sends the same body with the same key again. A reload does that by itself
  only within 10 minutes and while the cart still holds what was sent; later the buyer has to ask. The key and a fingerprint
  of the body are also kept in `localStorage` (`rs-checkout-pending`, 24 h), so another tab or a later visit with the same
  body cannot create a second order. A repeat keeps the key unless the order endpoint itself refuses it.
- **Order page that does not open** (lost connection, new deploy): checkout shows the order number and a full-load link.
  After a definitive refusal the attempt is dropped, so the corrected body gets a new key.
- **Personal data**: the typed form is a draft in `sessionStorage` (`rs-checkout-draft`), removed when the order is created.
  Nothing personal in `localStorage`, URLs or logs.
- **Order token**: sent only in `X-Order-Token`. Kept in `localStorage` (`rs-orders`, last 20, token only) so the page opens
  again; the shareable link carries it in the fragment (`#t=`), which the page removes from the address bar once stored. The
  order page sets `referrer: no-referrer`.
- **Refresh** of the status: on return to the tab, with a button, and every 60 s only while a payment is pending or in review
  and the tab is visible.

## Code

- `checkout/`: draft, attempt, validation, error messages, `CheckoutStore` (no DOM).
- `order/`: token storage, presentation of the states, `OrderStore`.
- `data-access/order.api.ts`: order endpoints; the receipt goes by `XMLHttpRequest` because `withFetch()` reports no upload progress.
- `CartStore`: `setPickupBranch` (sent in the quote) and `removeOrdered`.
- `libs/ui`: `rs-order-summary`, `rs-copy-field`; `rs-stepper` gained `collapse` and `rs-status-timeline` gained `stack`
  so neither scrolls sideways on a phone. Everything else is reused.
