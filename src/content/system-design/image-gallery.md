## What the interviewer is testing

Design a Pinterest-style gallery: columns of images with different heights, endless scrolling, and a detail view. It tests **layout algorithms, image performance, virtualization in two dimensions and layout stability**.

## The whole flow at a glance

```flow
== First view
user | Opens a board
app | Asks for the first page of images
server | Sends each image's size and colour | Also a cursor for the next page
app | Places each one in the shortest column | Position is known before download
screen | Shows colour boxes in place | Nothing shifts later
screen | Loads the right image size | From the CDN, first row first
== Scroll
user | Scrolls down
app | Picks only items near the viewport | Others are removed from the page
app | Near the end: asks for more | ! Fails: keep the grid, show Retry
server | Returns the next page
screen | Appends below existing images | Old ones never move
== Open one image
user | Clicks an image
screen | Opens it over the grid with its own URL
user | Presses Back
screen | Grid is exactly where it was
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Same-size tiles or masonry? | Masonry: equal widths, natural heights |
| Does the server know image sizes? | Yes, width and height come with each item |
| Responsive? | One to six columns by screen width |
| What happens on click? | A detail overlay with its own URL |
| Indexable by search engines? | Yes for public boards |

## Requirements

### Functional

- Show a masonry grid that loads more on scroll.
- Reflow when the window size changes.
- Open an image in a detail view and return to the same place.
- Save an image to a collection.

### Non-functional

- No layout shift as images load.
- Smooth scrolling after thousands of items.
- Download only the pixels that are needed.
- Works with keyboard and screen reader.

### Out of scope

Recommendation ranking, editing tools, upload.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    Page["Gallery page"]
    Grid["Masonry grid"]
    Layout["Layout engine<br/>positions for each id"]
    Window["Window manager<br/>what is near the viewport"]
    Loader["Image loader<br/>priority and placeholders"]
    Store[("Pins by id, ordered ids, cursor")]
    Data["API client"]
  end
  API["Gallery API"]
  CDN["Image CDN<br/>resizes and converts"]
  Page --> Grid
  Data --> API
  Data --> Store --> Layout --> Window --> Grid
  Grid --> Loader --> CDN
  Window -->|near the end| Data
```

| Part | Responsibility |
| --- | --- |
| Layout engine | Pure function: items, column count and width in, rectangles out |
| Window manager | Picks the rectangles that intersect the viewport plus a buffer |
| Masonry grid | Absolutely positions only those items |
| Image loader | Chooses the right size and priority, shows placeholders |
| Image CDN | Creates width and format variants from one original |

**Rendering:** server-render the first screen with a CSS layout for search engines and fast LCP, then let the client take over positioning.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Gallery["GalleryPage"] --> Masonry["MasonryGrid"]
  Gallery --> Modal["PinDetailModal (route)"]
  Masonry --> Cell["PinCell (positioned)"]
  Masonry --> Sentinel["LoadMoreSentinel"]
  Cell --> Img["ResponsiveImage"]
  Cell --> Overlay["HoverActions"]
  Img --> Placeholder["ColourPlaceholder"]
  Modal --> Large["LargeImage"]
  Modal --> Related["RelatedGrid"]
```

### The masonry algorithm

Place each item in the **currently shortest column**.

```mermaid
flowchart TB
  A["Next item"] --> B["Find the shortest column"]
  B --> C["x = column index times column width plus gaps<br/>y = height of that column"]
  C --> D["height = column width times item height divided by item width"]
  D --> E["Add height and gap to that column"]
  E --> F{"More items?"}
  F -->|yes| A
  F -->|no| G["Return rectangles and column heights"]
```

```ts
interface Rect { id: string; x: number; y: number; width: number; height: number }

function layout(pins: Pin[], columns: number, width: number, gap = 16, heights = Array(columns).fill(0)) {
  const columnWidth = (width - gap * (columns - 1)) / columns
  const rects: Rect[] = pins.map((pin) => {
    let column = 0
    for (let i = 1; i < columns; i++) if (heights[i] < heights[column]) column = i
    const height = (columnWidth * pin.height) / pin.width
    const rect = { id: pin.id, x: column * (columnWidth + gap), y: heights[column], width: columnWidth, height }
    heights[column] += height + gap
    return rect
  })
  return { rects, heights }
}
```

- Cost is the number of items times the number of columns, which is tiny.
- Keep the returned `heights` so a **new page is appended** without moving earlier items.
- A column count change recomputes everything; keep the first visible item in view afterwards.

### Windowing

Items are not sorted purely by `y` across columns, so keep **one sorted array per column** and binary search each for the first rectangle that reaches the viewport. Render until a rectangle starts below it. The container is given the height of the tallest column so the scrollbar is right.

## Data model

```ts
interface Pin {
  id: string
  width: number
  height: number
  color: string             // dominant colour for the placeholder
  alt: string
  src: string               // base URL; the client adds width and format
}

interface GalleryState {
  pinsById: Record<string, Pin>
  order: string[]
  nextCursor: string | null
  columns: number
  rects: Rect[][]           // one list per column
}
```

## API design

```text
GET /boards/{id}/pins?cursor=abc&limit=30

{ "items": [ { "id": "p9", "width": 1200, "height": 1800, "color": "#8a6d5a",
               "alt": "Wooden desk by a window", "src": "https://img.example.com/p9" } ],
  "nextCursor": "def" }

Image: https://img.example.com/p9?w=480&fmt=auto
```

- Dimensions in the response are what make **zero layout shift** possible.
- `fmt=auto` lets the CDN pick AVIF or WebP from the `Accept` header. Cache keys must then vary on it.
- Offer a fixed set of widths (for example 240, 360, 480, 720, 960) so the cache is reused.

## Key flow: scrolling to a new page

```mermaid
sequenceDiagram
  participant V as Viewport
  participant W as Window manager
  participant D as API client
  participant L as Layout engine
  participant G as Grid
  V->>W: scroll
  W->>G: render items in range
  W->>D: within two screens of the end
  D->>D: ignore if a request is already running
  D-->>L: new pins
  L-->>W: rectangles appended below existing ones
  W->>G: update container height
```

## Deep dives

### Why not CSS only?

| Approach | Good | Problem |
| --- | --- | --- |
| CSS multi-column | No JavaScript | Fills top to bottom per column, so appending a page reshuffles items |
| Grid with row spans | Native | Needs span arithmetic and still renders every node |
| Flex columns | Simple, server-friendly | Column count changes need redistribution |
| JavaScript absolute positions | Full control and virtualization | Needs dimensions and resize handling |

Native masonry layout in CSS has been under standardisation and support differs between browsers, so check current support before relying on it.

### Image performance

```text
<img src="p9?w=480" srcset="p9?w=360 360w, p9?w=480 480w, p9?w=960 960w"
     sizes="(min-width: 1200px) 20vw, (min-width: 700px) 33vw, 50vw"
     width="1200" height="1800" loading="lazy" decoding="async" alt="Wooden desk by a window">
```

- The first row loads eagerly with high priority; everything else is lazy.
- Paint the dominant colour or a tiny blurred preview in the reserved box.
- Cancel work for items that leave the window by removing them; the browser may then drop the request.
- On slow connections or data-saver, request smaller widths.

### Fast scrolling

Update the visible range at most once per frame with `requestAnimationFrame`, use passive scroll listeners, and position with `transform: translate()` so moving items does not trigger layout. Use a buffer of one or two screens, larger in the scroll direction.

### Detail view and back navigation

Open the detail as an overlay on a nested route such as `/pin/p9`. The grid stays mounted underneath, so position is preserved. A direct visit to that URL renders a full page. If the grid must remount, cache items, rectangles and scroll offset and restore them before painting.

### Resize

Observe the container with `ResizeObserver`, and recompute only when the **column count** or width actually changes. Debounce slightly while dragging. Anchor on the first visible id so the user stays near the same content.

## Performance, accessibility and security

- Measure LCP, CLS, bytes of images per session and dropped frames.
- Absolute positioning must not break reading order: keep DOM order equal to feed order.
- Each pin is a link with meaningful alt text; hover actions must also appear on focus and work on touch.
- Virtualization removes focused nodes: keep the focused item mounted.
- Offer a "load more" button as an alternative to endless scroll so footer content stays reachable.
- Respect `prefers-reduced-motion` for reflow animations.
- Serve user images from a separate domain and strip location metadata on upload.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Layout | JavaScript, shortest column | CSS columns | A small static gallery |
| DOM | Virtualized | All items | Under a few hundred items |
| Sizes | From the server | Measure after load | You do not control the data, accepting layout shift |
| Detail | Overlay route | New page | The grid does not need to be kept |
| Paging | Infinite scroll | Numbered pages | Users need to return to an exact spot or reach the footer |

## Follow-up questions

### The server cannot send dimensions. What now?

Reserve a default ratio and read natural sizes on load, applying changes only below the viewport. Better: have an image service compute and store dimensions once.

### Order matters: items should read roughly left to right. How?

Shortest-column placement keeps nearby items near each other. If strict row order matters, use equal-height cropped tiles instead of masonry.

### How do you handle 100,000 items?

Windowing keeps the DOM bounded. Also cap data in memory by evicting far-off pages and keeping only their rectangles, and refetch if the user scrolls back.

## 60-second recap

The server sends **dimensions and a colour** per image. A pure **shortest-column layout** produces rectangles that are appended, never reshuffled. Only rectangles near the viewport are rendered, found by **binary search per column**. Images use `srcset`, lazy loading and a CDN that resizes. The detail view is an **overlay route**, keeping scroll position, and DOM order and focus are handled for accessibility.
