## What the interviewer is testing

Design a dashboard of charts and tables with shared filters, possibly with live data. It tests **data fetching for many widgets, rendering large datasets, chart technology, layout configuration, real-time updates and resilience** when some widgets fail.

## The whole flow at a glance

```flow
== Open the dashboard
user | Opens a dashboard link
app | Reads filters and date range from the URL
server | Returns the layout and widget list
screen | Draws empty cards in their places
app | Queries visible widgets first | Same query is sent only once
server | Returns results as each is ready | ! One fails: only that card errors
app | Reduces big data in a worker | Keeps peaks: min and max
screen | Charts fill in one by one
== Change a filter
user | Picks "Last 30 days"
app | Updates the URL, cancels old queries
server | Returns fresh results
screen | Old charts stay dimmed until replaced
== Live data
server | Streams new points
app | Groups them, redraws about once a second
screen | Chart moves | Paused when the tab is hidden
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| How many widgets? | Around 20 per dashboard |
| Data size per chart? | Up to hundreds of thousands of raw points |
| Real time? | Some widgets refresh every few seconds |
| Can users customise? | Add, move and resize widgets |
| Share and export? | Share links and export CSV |

## Requirements

### Functional

- A grid of line, bar, table and number widgets.
- Global date range and filters, plus per-widget settings.
- Drill down from a chart.
- Save layouts and share views.
- Auto refresh.

### Non-functional

- First widgets visible quickly.
- Interaction stays responsive with large data.
- One failing query does not break the page.
- Charts are understandable without sight or colour.

### Out of scope

Query engine, alerting backend, report scheduling.

## High-level design (HLD)

```mermaid
flowchart TB
  URL["URL: range and filters"] --> Page["Dashboard page"]
  Config[("Dashboard config")] --> Page
  Page --> Grid["Widget grid"]
  Grid --> Widget["Widget container<br/>loading, error, visibility"]
  Widget --> Data["Query layer<br/>cache, dedupe, scheduling"]
  Data --> API["Query API"]
  Data --> Live["Live stream"]
  Data --> Worker["Web Worker<br/>transform and downsample"]
  Worker --> Chart["Chart renderer<br/>SVG or canvas"]
  Chart --> Widget
```

| Part | Responsibility |
| --- | --- |
| Config | Which widgets exist, their queries and positions |
| Widget container | Same frame for every widget: title, states, menu, error boundary |
| Query layer | Combines identical queries, limits concurrency, refreshes |
| Worker | Heavy shaping away from the main thread |
| Renderer | Draws what fits the pixels available |

The dashboard is **driven by configuration**. Adding a chart type means registering a renderer and a data transform.

## Low-level design (LLD)

```mermaid
classDiagram
  class WidgetDefinition {
    +type string
    +transform(raw, options)
    +component
    +defaultSize
  }
  class WidgetRegistry {
    +register(definition)
    +get(type) WidgetDefinition
  }
  class QueryScheduler {
    +request(query, priority)
    +cancel(key)
    -maxInFlight number
  }
  class WidgetInstance {
    +id string
    +type string
    +query Query
    +layout Rect
  }
  WidgetRegistry o-- WidgetDefinition
  WidgetInstance ..> WidgetRegistry
  WidgetInstance ..> QueryScheduler
```

### Widget state

```mermaid
stateDiagram-v2
  [*] --> Waiting : off screen
  Waiting --> Loading : becomes visible
  Loading --> Ready
  Loading --> Empty
  Loading --> Failed
  Ready --> Refreshing : filters or timer
  Refreshing --> Ready
  Refreshing --> Stale : refresh failed
  Stale --> Refreshing : retry
  Failed --> Loading : retry
```

`Stale` keeps the last good chart with a clear "last updated" time.

### Downsampling

A chart 800 pixels wide cannot show 100,000 points. Aggregate on the server by time bucket. When the client must reduce points, keep the **minimum and maximum** of each bucket so spikes survive.

```ts
function minMaxDownsample(points: Point[], buckets: number): Point[] {
  const size = Math.ceil(points.length / buckets)
  const out: Point[] = []
  for (let i = 0; i < points.length; i += size) {
    const slice = points.slice(i, i + size)
    let min = slice[0], max = slice[0]
    for (const p of slice) { if (p.y < min.y) min = p; if (p.y > max.y) max = p }
    out.push(...(min === max ? [min] : [min, max].sort((a, b) => a.x - b.x)))
  }
  return out
}
```

Averaging instead would hide exactly the spikes people look for.

## Data model

```ts
interface Dashboard { id: string; title: string; version: number; widgets: WidgetInstance[] }
interface Query { metric: string; groupBy?: string; filters: Record<string, string[]>; range: { from: string; to: string }; bucket: string }
interface Series { name: string; unit: string; points: [number, number | null][] }   // null means no data, not zero
```

## API design

```text
GET  /dashboards/{id}
PUT  /dashboards/{id}               { version, widgets }
POST /query                         { queries: [ { id, metric, range, bucket } ] }
GET  /stream?metrics=orders,errors  server-sent events
POST /exports                       -> job id, later a download link
```

A batch endpoint saves requests, but one slow query must not delay the others: stream results as they finish, or send separate requests over HTTP/2 with a concurrency limit.

## Key flow: changing the date range

```mermaid
sequenceDiagram
  actor U as User
  participant F as Filter bar
  participant P as Page
  participant Q as Query scheduler
  participant A as Query API
  participant W as Worker
  U->>F: choose last 30 days
  F->>P: update URL
  P->>Q: cancel old queries
  P->>Q: request visible widgets first
  Q->>A: queries
  A-->>Q: results as ready
  Q->>W: transform
  W-->>P: chart data
  P-->>U: widgets update one by one
  P->>Q: request off-screen widgets later
```

## Deep dives

### SVG, canvas or WebGL

| | SVG | Canvas | WebGL |
| --- | --- | --- | --- |
| Good up to | A few thousand shapes | Tens or hundreds of thousands | Millions |
| Events | Per element | Manual hit testing | Manual |
| Accessibility | Easier | Needs a text alternative | Needs a text alternative |

Use SVG by default and canvas for dense series. A transparent layer on top handles tooltips.

### Live data

Buffer incoming points and redraw at most once or twice a second. Keep a fixed-length window. Pause when the tab is hidden, then refetch on return rather than replaying a backlog. Let users pause updates to read a value.

### Consistency

Widgets loaded at different moments can disagree. Send the same absolute `to` timestamp to every query in a refresh, and show it. Make time zones explicit.

### Layout editing

Store positions in grid units, with a separate arrangement for small screens. Provide move and resize through a menu or keyboard, not only drag. Save with a version to detect concurrent edits.

### Bundle size

Lazy load chart types and the editing mode. Import only the chart library parts used.

## Performance, accessibility and security

- Render visible widgets first, reserve their size, and watch main-thread long tasks.
- Give each chart a text summary and a table view; use labels, shapes or patterns besides colour; reach data points by keyboard.
- Authorise queries on the server per row and metric; never accept raw query language from the browser; shared links must not widen access.
- Escape CSV exports against formula injection.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Aggregation | Server | Client | Small data and instant re-slicing |
| Requests | Per widget, limited | One big batch | Queries are all fast |
| Live | SSE | Polling | Updates are minutes apart |
| Rendering | SVG then canvas | WebGL | Millions of points |
| Layout | Config driven | Hand-coded pages | One fixed dashboard |

## Follow-up questions

### The page freezes when a filter changes. How do you investigate?

Record a performance profile. Look for large transforms, too many DOM nodes and every widget rendering at once. Move work to a worker, reduce points and schedule updates.

### How do you show missing data?

Leave a gap. Drawing zero or joining the line claims something that was not measured.

### How would you add cross-filtering?

Clicking a bar adds a filter to the shared URL state, and widgets that declare that dimension refetch.

## 60-second recap

A **config-driven grid** with a shared widget frame, filters in the **URL**, and a **query scheduler** that dedupes, prioritises visible widgets and cancels stale work. Aggregate on the server, downsample with **min and max**, transform in a **worker**, draw with SVG or canvas, throttle live updates, isolate failures and provide table alternatives.
