## What the interviewer is testing

Design the product listing page (search results or a category) and the product detail page of a shop. This is a favourite for e-commerce companies. It tests **rendering strategy, SEO, filter state in the URL, caching data that changes at different speeds, and page performance**.

## The whole flow at a glance

```flow
== Browse the list
user | Opens a category
server | Sends a ready-made page | Cached near the user, good for SEO
screen | Products and filters are visible
user | Ticks a filter
app | Writes the filter into the URL | Back button and sharing work
server | Returns matching products and counts | ! Fails: keep old results, Retry
screen | List updates
== Open a product
user | Clicks a product
server | Sends cached product page | Title, photos, description
screen | Main image and price show first
app | Asks for stock and delivery date | These change often
server | Returns live values
screen | Fills the reserved space | No layout shift
== Add to cart
user | Picks size, presses Add to cart
screen | Cart count goes up at once
server | Confirms and checks stock | ! Sold out: undo and explain
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Catalogue size? | Hundreds of thousands of products |
| How fresh must price and stock be? | Price within minutes, stock exact at checkout |
| Is SEO important? | Critical for both pages |
| Filters and sorting? | Many filters, multi-select, with counts |
| Personalised? | Recommendations and prices for logged-in users in places |

## Requirements

### Functional

- List products with filters, sorting and pagination.
- Show a product page with images, variants, price, stock, delivery estimate and reviews.
- Add to cart.
- Keep filters in the URL.

### Non-functional

- Fast LCP on mobile networks.
- Search engines can read and index pages.
- Correct price and availability.
- No layout shift.

### Out of scope

Checkout and payment, search ranking, seller tools.

## High-level design (HLD)

```mermaid
flowchart TB
  User["Browser"] --> Edge["CDN and edge cache"]
  Edge -->|miss or stale| SSR["Rendering server"]
  SSR --> Catalog["Catalogue service"]
  SSR --> Search["Search service with facets"]
  User -->|live data| Live["Price, stock, offers"]
  User --> Cart["Cart service"]
  User --> Reviews["Reviews, loaded on scroll"]
  User --> Img["Image CDN"]
  Catalog -.->|product changed| Edge
```

The key idea is to **split data by how fast it changes and who it belongs to**.

| Data | Changes | Where it is rendered |
| --- | --- | --- |
| Title, images, description | Rarely | Static or cached server HTML |
| Price, offers | Often | Server HTML with short cache, confirmed on the client |
| Stock, delivery by postcode | Constantly, per user | Client request |
| Cart, recommendations | Per user | Client request |
| Reviews | Slowly | First few in HTML, rest on demand |

### Rendering choice

```mermaid
flowchart TB
  Q{"Which page?"} --> P["Popular product pages"]
  Q --> T["Long tail products"]
  Q --> L["Listing with filters"]
  Q --> C["Cart and account"]
  P --> ISR["Pre-render and revalidate"]
  T --> OnDemand["Render on first request, then cache"]
  L --> SSR["Server render, cache common URLs"]
  C --> CSR["Client render, no indexing"]
```

Never put personal data into HTML that a shared cache stores.

## Low-level design (LLD)

### Component trees

```mermaid
flowchart LR
  PLP["ProductListingPage"] --> Filters["FilterPanel"]
  PLP --> Chips["AppliedFilterChips"]
  PLP --> Sort["SortSelect"]
  PLP --> Grid["ProductGrid"]
  PLP --> Pager["Pagination"]
  Grid --> Card["ProductCard"]
  PDP["ProductDetailPage"] --> Gallery["ImageGallery"]
  PDP --> Info["TitlePriceRating"]
  PDP --> Variant["VariantSelector"]
  PDP --> Delivery["DeliveryChecker"]
  PDP --> Buy["AddToCartBar"]
  PDP --> Reviews["ReviewsSection"]
```

### URL as the source of truth

```ts
function parseFilters(params: URLSearchParams): Query {
  return {
    brand: params.getAll('brand').sort(),
    priceMax: Number(params.get('priceMax')) || undefined,
    sort: params.get('sort') ?? 'relevance',
    page: Math.max(1, Number(params.get('page')) || 1),
  }
}

function toggle(params: URLSearchParams, key: string, value: string) {
  const next = new URLSearchParams(params)
  const values = next.getAll(key)
  next.delete(key)
  const updated = values.includes(value) ? values.filter((v) => v !== value) : [...values, value]
  updated.forEach((v) => next.append(key, v))
  next.delete('page') // a new filter starts from the first page
  next.sort()         // one URL per combination, better for caching
  return next
}
```

Back, forward, refresh and sharing then work with no extra state.

### Variant selection

```mermaid
stateDiagram-v2
  [*] --> Incomplete : some options unchosen
  Incomplete --> Resolved : all options chosen
  Resolved --> InStock : stock confirmed
  Resolved --> OutOfStock : none left
  InStock --> Adding : add to cart
  Adding --> Added : success
  Adding --> InStock : error shown
  InStock --> Resolved : option changed
  OutOfStock --> Resolved : option changed
```

Compute which option values are available **given the other selections**, and show impossible ones as unavailable rather than hiding them.

## Data model

```ts
interface ProductSummary { id: string; slug: string; title: string; image: Image; price: Money; rating: number }

interface Product extends ProductSummary {
  description: string
  images: Image[]
  options: { name: string; values: string[] }[]
  variants: { sku: string; options: Record<string, string>; price: Money }[]
}

interface Money { amount: number; currency: string }   // minor units, integers
interface Facet { key: string; values: { value: string; count: number; selected: boolean }[] }
```

## API design

```text
GET  /search?category=shoes&brand=acme&sort=price_asc&page=2
     -> { items, facets, total, page }
GET  /products/{id}
GET  /products/{id}/availability?pincode=302017
     -> { sku, inStock, price, deliveryBy }
GET  /products/{id}/reviews?cursor=
POST /cart/items     { sku, quantity }   with an Idempotency-Key header
```

Facet counts come from the search service in the same response, so they always match the results. Numbered pages suit listings because users and crawlers can return to them.

## Key flow: opening a product page

```mermaid
sequenceDiagram
  actor U as Shopper
  participant E as Edge cache
  participant S as Renderer
  participant B as Browser app
  participant L as Live services
  U->>E: GET /product/running-shoe
  alt cached
    E-->>U: HTML
  else miss
    E->>S: render
    S-->>E: HTML with cache headers
    E-->>U: HTML
  end
  Note over U: Image and price visible
  B->>B: hydrate interactive parts
  B->>L: stock, delivery and personal offers
  L-->>B: live values
  B-->>U: update reserved areas
```

## Deep dives

### Performance budget

- The main product image: preload or high priority, correct size, modern format, never lazy.
- Reserve space for price, offers and delivery text so late data does not push content.
- Hydrate only interactive parts; server components or islands reduce JavaScript for the static description.
- Load reviews, recommendations and third-party scripts after the main content.
- Prefetch a product page on hover or when a card is near the viewport, within data-saver limits.

### SEO

- Server-rendered titles, descriptions, prices and links.
- Structured data for product, price, availability and rating that **matches what is visible**.
- A canonical URL; block or canonicalise the endless filter combinations while keeping valuable category and brand pages indexable.
- Real anchor links in pagination.
- Correct status codes: 404 for missing products, redirects for moved ones.

### Cache invalidation

Tag cached pages with product ids. When a price changes, purge by tag. Use `stale-while-revalidate` so users are not made to wait. The checkout always reads the authoritative price.

### Filtering experience

On desktop apply each change immediately; on mobile collect changes in a sheet and apply once. While loading, keep the old results dimmed instead of blanking the grid, cancel the previous request, and keep scroll position sensible.

### Add to cart

Update the badge optimistically, then confirm. If stock ran out, roll back and explain. Send an idempotency key so retries do not add twice.

## Performance, accessibility and security

- Measure Core Web Vitals per page type and watch conversion beside them.
- Filters are real form controls in a `fieldset`; announce the new result count in a live region.
- Variant choices are radio groups with text labels, not colour alone.
- Never trust a price from the client. Sanitise review text. Limit third-party scripts, especially near checkout.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Rendering | Cached server HTML plus client live data | Pure client rendering | Pages are private and never indexed |
| Paging | Numbered pages | Infinite scroll | Browsing for inspiration |
| Filtering | On the server | In the browser | The whole list is small |
| Price in HTML | Yes, short cache | Client only | Prices are personal for everyone |
| Static generation | Popular pages only | Every page | A small catalogue |

## Follow-up questions

### A flash sale changes prices every minute. What changes?

Move price and stock to a live request or edge-computed fragment, keep the rest cached, protect the services with a queue or rate limit, and make the server the only judge at checkout.

### How do you run A/B tests without layout flicker?

Decide the variant at the edge or on the server, and include the variant in the cache key.

### How would you support many countries?

Locale and currency in the URL, formatting with `Intl`, per-region cache keys and `hreflang` links.

## 60-second recap

**Split data by freshness**: cached server HTML for product content, client requests for stock, delivery and personal data. **Filters live in the URL**, results and facet counts come from the server, and pages are numbered. Prioritise the main image, reserve space for late data, add structured data and canonicals, purge by tag, and let the **server** decide price and stock.
