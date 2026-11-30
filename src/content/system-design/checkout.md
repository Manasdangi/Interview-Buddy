## What the interviewer is testing

Design a multi-step checkout ending in payment. Money is involved, so the interviewer looks for **correctness: no double charges, a trustworthy order total, safe handling of card data, recovery from refresh, redirects and timeouts**, plus good forms.

## The whole flow at a glance

```flow
== Start checkout
user | Presses Checkout
server | Creates a session and holds stock | Server calculates the total
screen | Shows the address step
user | Enters address, picks delivery
server | Saves it and updates the total | ! Price changed: show the new total
== Pay
user | Chooses a method, presses Pay
screen | Disables the Pay button | Stops a double click
app | Sends the request with an idempotency key | Retry can never charge twice
server | Creates a payment with the provider
screen | Provider's secure card fields confirm | Our code never sees the card
user | Completes OTP or UPI approval
== Confirm the result
server | Provider tells our server (webhook) | This is the trusted answer
app | Asks the server for the status | A return URL alone proves nothing
screen | Shows success or failure
screen | If unknown: shows "Pending" | ! Do not offer to pay again yet
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Guest checkout? | Yes, and logged-in users |
| Payment methods? | Cards, UPI or bank transfer, wallets, cash on delivery |
| Own card processing? | No, a payment provider handles card data |
| Stock reservation? | Held for a few minutes during payment |
| Platforms? | Mobile web first |

## Requirements

### Functional

- Steps: cart review, address, delivery option, payment, confirmation.
- Apply coupons.
- Pay with several methods, including ones that redirect to a bank.
- Show a clear success, failure or pending result.

### Non-functional

- A customer is **never charged twice** for one order.
- Progress survives refresh and the back button.
- Card details never touch our servers or scripts.
- Fast and usable on slow phones.

### Out of scope

Payment processing internals, fraud models, refunds.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    Flow["Checkout flow<br/>steps and guards"]
    Forms["Address and payment forms"]
    Session["Checkout session cache"]
    Hosted["Provider payment fields<br/>in cross-origin iframe"]
  end
  API["Checkout API"]
  Orders["Order service"]
  Inv["Inventory"]
  PSP["Payment provider"]
  Bank["Bank or UPI app"]
  Flow --> Forms
  Flow <--> Session
  Session <--> API
  API --> Orders
  API --> Inv
  API --> PSP
  Hosted --> PSP
  PSP <--> Bank
  PSP -.->|webhook| API
```

| Part | Responsibility |
| --- | --- |
| Checkout flow | Decides which step is allowed and where to go next |
| Checkout session | Server-owned record of items, address, totals and status |
| Hosted payment fields | Collect card data inside the provider's iframe and return a token |
| Webhook | The provider's **authoritative** report of the payment result |

Two principles carry the design: **the server owns the state and the totals**, and **the client's view of payment success is never final**.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Page["CheckoutPage"] --> Steps["StepIndicator"]
  Page --> Router["StepRouter with guards"]
  Page --> Summary["OrderSummary"]
  Router --> Address["AddressStep"]
  Router --> Delivery["DeliveryStep"]
  Router --> Pay["PaymentStep"]
  Router --> Result["ResultStep"]
  Pay --> Methods["PaymentMethodList"]
  Pay --> Fields["HostedCardFields"]
  Pay --> Button["PayButton"]
```

### Payment state machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Creating : press pay
  Creating --> Authorising : intent created
  Creating --> Idle : error, safe to retry
  Authorising --> Verifying : provider returns
  Authorising --> Idle : user cancels
  Verifying --> Succeeded : server confirms
  Verifying --> Failed : server says failed
  Verifying --> Pending : no answer yet
  Pending --> Succeeded : later confirmation
  Pending --> Failed : later failure
  Failed --> Idle : try another method
  Succeeded --> [*]
```

The pay button is enabled **only in Idle**. `Pending` is a real state: telling the customer "failed" while the bank has taken money leads to double payment.

### Idempotent payment call

```ts
async function pay(sessionId: string, method: PaymentMethod) {
  // One key per attempt, reused if the request is retried or the page reloads
  const key = sessionStorage.getItem(`pay-key:${sessionId}`) ?? crypto.randomUUID()
  sessionStorage.setItem(`pay-key:${sessionId}`, key)

  const intent = await api.post(`/checkout/${sessionId}/payments`, { method }, {
    headers: { 'Idempotency-Key': key },
    timeout: 15_000,
  })
  return provider.confirm(intent.clientSecret)
}
```

Clear the key only after a definite failure, before a new attempt. After a **timeout** do not create a new key: ask the server for the status.

### Polling for the result

```ts
async function waitForResult(sessionId: string) {
  for (const delay of [1000, 2000, 3000, 5000, 8000, 13000]) {
    const { status } = await api.get(`/checkout/${sessionId}/status`)
    if (status !== 'pending') return status
    await sleep(delay)
  }
  return 'pending' // show "we will confirm by message", do not offer to pay again yet
}
```

## Data model

```ts
interface CheckoutSession {
  id: string
  version: number                    // rejects updates made on stale data
  items: { sku: string; quantity: number; unitPrice: number }[]
  address?: Address
  deliveryOption?: string
  coupon?: { code: string; discount: number }
  totals: { subtotal: number; shipping: number; tax: number; discount: number; payable: number }
  status: 'open' | 'payment_pending' | 'paid' | 'expired'
  expiresAt: string
}
```

Money is stored as **integers in the smallest unit**. The client displays totals; it never calculates the amount to charge.

## API design

```text
POST  /checkout                              create from cart, reserve stock
GET   /checkout/{id}                         restore after refresh
PATCH /checkout/{id}      { version, address }
POST  /checkout/{id}/coupon                  { code }
POST  /checkout/{id}/payments                Idempotency-Key header
GET   /checkout/{id}/status
```

A `PATCH` with an old `version` returns `409` with the fresh session, so a price change is shown to the customer instead of silently charged.

## Key flow: card payment with a bank check

```mermaid
sequenceDiagram
  actor U as Customer
  participant C as Checkout app
  participant A as Checkout API
  participant P as Payment provider
  participant B as Bank page
  U->>C: press pay
  C->>A: create payment with idempotency key
  A->>A: recalculate total and check stock
  A->>P: create payment intent
  A-->>C: client secret
  C->>P: confirm with hosted card fields
  P->>B: extra authentication
  U->>B: enter one-time code
  B-->>C: redirect back to return URL
  P-->>A: webhook with result
  C->>A: get status
  A-->>C: paid
  C-->>U: confirmation page
```

The return URL only means "the customer came back". The page **asks the server** what happened.

## Deep dives

### Step guards and the back button

Each step has a URL, and a guard sends the user to the first incomplete step. After success, replace history so going back does not reopen payment. Warn before leaving while a payment is being verified.

### Refresh, tabs and expiry

On load, fetch the session by id. If it is paid, show confirmation; if pending, resume polling; if expired, explain and rebuild from the cart. Two tabs share the same session and idempotency rules, so the server rejects a second charge.

### Card data and compliance

Card fields come from the provider in a **cross-origin iframe**, so our JavaScript cannot read them. This greatly reduces the card industry compliance scope. Never log or send card numbers to analytics. On payment pages keep third-party scripts to a minimum and control them with a Content Security Policy.

### Forms that convert

Use correct `autocomplete` values and input modes, few fields, address lookup from postcode, validation on blur with specific messages, and keep everything typed when a request fails.

### UPI and app switching

The browser opens a payment app or shows a QR code. The page may be suspended, so check the status when it becomes visible again as well as on a timer.

## Performance, accessibility and security

- Load the payment SDK only on the payment step, but preconnect earlier.
- Move focus to the step heading on navigation, announce errors, and make the summary available on small screens.
- Do not impose short timers without warning and a way to extend.
- Protect state-changing calls against CSRF, use secure cookies, and validate everything on the server.
- Track drop-off by step, payment success by method and the share of pending results.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| State | Server session | Client storage only | Never for amounts or payment status |
| Layout | Steps | Single page | Very few fields and returning users |
| Card entry | Hosted iframe fields | Redirect to provider | Fastest integration is the priority |
| Confirmation | Poll with webhook | Push over SSE | Confirmation often takes long |
| Stock | Reserve at checkout | Check at payment only | Stock is practically unlimited |

## Follow-up questions

### The request to pay times out. What do you show?

"We are checking your payment." Query the status with the same session. Offer a retry only after the server confirms nothing was charged.

### What stops a user editing the price in dev tools?

The server calculates the amount from its own prices and coupons, and verifies the provider's amount against the order.

### How would you add a new payment method?

Define an adapter with `render`, `validate` and `confirm`, and let the server say which methods are available for this order.

## 60-second recap

A **server-owned checkout session** with versioned updates and server-calculated totals. Card data stays in **provider iframes**. Payment is a **state machine** with an **idempotency key**, a real **pending** state and confirmation from the server (webhook plus polling), never from the redirect. Steps are guarded URLs that survive refresh, forms are fast and accessible, and success is measured per step and method.
