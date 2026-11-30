## What the interviewer is testing

Design a reusable data table (data grid): sorting, filtering, pagination or endless scrolling, selection and large datasets. The interviewer looks at **where data work happens, virtualization, column configuration, state design and accessibility**.

## The whole flow at a glance

```flow
== Load the table
user | Opens the page
app | Reads sort, filter and page from the URL
screen | Shows a loading skeleton
server | Filters, sorts and returns one page | ! Fails: error message and Retry
screen | Draws only the visible rows | This is called virtualization
== Filter and sort
user | Types in a filter
app | Waits briefly, goes back to page 1
app | Cancels the old request, sends a new one | Old results never overwrite
screen | Keeps old rows dimmed meanwhile
server | Returns rows and total count
screen | Shows the new rows | None found: show an empty state
== Select and act
user | Chooses "select all matching"
app | Remembers the filter, not every id
user | Presses Archive
server | Applies it to all matching rows
screen | Refreshes the table
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| How many rows and columns? | Up to a million rows on the server, about 50 columns |
| Client or server data operations? | Support both |
| Editing? | Inline editing of some cells |
| Column features? | Resize, reorder, hide, pin |
| Reusable across teams? | Yes |

## Requirements

### Functional

- Define columns with custom cell rendering.
- Sort, filter, search and page.
- Select rows, including "select all matching".
- Resize, hide, reorder and pin columns, remembered per user.
- Loading, empty and error states.

### Non-functional

- Smooth scrolling with large data.
- Fast response to sorting and typing.
- Keyboard and screen reader usable.
- Easy to use for the simple case.

### Out of scope

Formulas, pivot tables, multi-user editing.

## High-level design (HLD)

```mermaid
flowchart TB
  Page["Page"] --> Table["Table component"]
  Table --> State["Table state<br/>sort, filters, page, selection, columns"]
  State --> Pipeline{"Data mode"}
  Pipeline -->|client| Local["Filter, sort, page in memory<br/>or in a Web Worker"]
  Pipeline -->|server| Query["Query builder and cache"]
  Query --> API["Data API"]
  Local --> Rows["Visible row model"]
  Query --> Rows
  Rows --> Virtual["Row and column virtualizer"]
  Virtual --> Render["Header, body, footer"]
  State --> URL["URL and saved preferences"]
```

The central split is a **headless core** (state and row model) and a **view** that renders it. The same core can drive different designs.

### Client or server?

| Rows | Approach |
| --- | --- |
| Up to a few thousand | Client side is simple and instant |
| Tens of thousands | Client with virtualization, heavy work in a worker |
| More, or changing often | Server sorting, filtering and paging |

Sorting only the loaded page while the data lives on the server gives **wrong answers**. Say this clearly.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  DT["DataTable"] --> Toolbar["Toolbar: search, filters, column menu"]
  DT --> Scroll["ScrollContainer"]
  DT --> Footer["Pagination and counts"]
  Scroll --> Head["Header (sticky)"]
  Scroll --> Body["Body (virtualized)"]
  Head --> HCell["HeaderCell: sort, resize"]
  Body --> Row["Row"]
  Row --> Cell["Cell renderer"]
  Cell --> Editor["CellEditor"]
```

### Core types

```ts
interface Column<Row> {
  id: string
  header: string
  accessor: (row: Row) => unknown
  cell?: (value: unknown, row: Row) => React.ReactNode
  sortable?: boolean
  filter?: 'text' | 'select' | 'range' | 'date'
  width?: number
  minWidth?: number
  pinned?: 'left' | 'right'
}

interface TableState {
  sort: { id: string; desc: boolean }[]
  filters: Record<string, unknown>
  search: string
  page: { index: number; size: number }
  selection: Selection
  columns: { order: string[]; hidden: string[]; widths: Record<string, number> }
}

type Selection =
  | { mode: 'some'; ids: Set<string> }
  | { mode: 'allMatching'; excluded: Set<string> }
```

The second selection mode means "select all 80,000 results" without downloading 80,000 ids.

### Row model pipeline

```mermaid
flowchart LR
  Raw["Rows"] --> F["Filter"] --> S["Sort"] --> P["Paginate"] --> V["Virtualize"] --> D["DOM"]
```

```ts
const filtered = useMemo(() => applyFilters(rows, filters, columns), [rows, filters, columns])
const sorted = useMemo(() => stableSort(filtered, comparator(sort, columns)), [filtered, sort, columns])
const visible = useMemo(() => paginate(sorted, page), [sorted, page])
```

Memoise each stage so changing the page does not filter and sort again. Compare text with a shared `Intl.Collator` and keep empty values in a defined place.

### Virtualization

```ts
const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan)
const last = Math.min(count, Math.ceil((scrollTop + height) / rowHeight) + overscan)
// spacer rows of height first * rowHeight and (count - last) * rowHeight keep the scrollbar correct
```

Variable heights need measuring and a running offset list. Wide tables also virtualize columns, while pinned columns are always rendered.

### Loading states

```mermaid
stateDiagram-v2
  [*] --> FirstLoad
  FirstLoad --> Ready : rows
  FirstLoad --> Empty : no rows
  FirstLoad --> Failed : error
  Ready --> Refreshing : sort, filter or page
  Refreshing --> Ready : rows
  Refreshing --> Empty : no match
  Refreshing --> Failed : error
  Failed --> FirstLoad : retry
```

`Refreshing` keeps old rows visible but dimmed, which avoids flashing.

## Data model

Keep server rows normalised by id in a cache keyed by the query, so an edit updates every page that shows the row. Persist column preferences separately, with a version number so old saved settings can be migrated.

## API design

```text
GET /orders?sort=-createdAt,total&status=paid&q=acme&cursor=abc&limit=100
    -> { rows, nextCursor, total }
PATCH /orders/{id}   { "status": "shipped", "version": 4 }
POST /orders/bulk    { "selection": { "mode": "allMatching", "filter": {...}, "excluded": [] }, "action": "archive" }
```

Use **cursor** paging for endless scrolling of changing data; use **offset or page numbers** when users must jump to page 40. The server whitelists sortable fields.

## Key flow: changing a filter in server mode

```mermaid
sequenceDiagram
  actor U as User
  participant T as Table state
  participant Q as Query layer
  participant A as API
  U->>T: type in filter
  T->>T: reset to first page and update URL
  T->>Q: new query key after debounce
  Q->>Q: abort previous request
  Q-->>T: cached rows if any
  Q->>A: GET with filters
  A-->>Q: rows and total
  Q-->>T: latest result only
  T-->>U: render visible rows
```

## Deep dives

### Re-render cost

Typing in a cell editor must not render a thousand cells. Keep editor state local, memoise rows, pass stable column definitions and let rows subscribe to their own selection state through a small store.

### Column resizing

During drag, change a **CSS variable** for the column width instead of React state, then commit on release. Every cell reads the variable, so nothing re-renders while dragging.

### Inline editing

Enter or double click to edit, Enter to save, Escape to cancel. Save optimistically, send the row version, and on a `409` show the newer value. Validate on both sides.

### Heavy client work

Move sorting and filtering of large arrays to a Web Worker. Transferring data has a cost, so keep the dataset in the worker and send back only indices or the visible rows.

### Export

Large exports belong on the server as a job with a download link. For CSV, escape quotes and neutralise cells that start with formula characters to prevent spreadsheet injection.

## Performance, accessibility and security

- Use a real `table` for read-only data: `caption`, `th` with scope, and `aria-sort` on the sorted header.
- Use the grid pattern with arrow key navigation **only** if cells are interactive.
- With virtualization set `aria-rowcount` and `aria-rowindex`.
- Announce result counts after filtering; checkboxes need labels naming the row.
- Authorise every row and column on the server; hiding a column in the browser hides nothing.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Architecture | Headless core plus view | Single configurable component | One team, one design |
| Data work | Server | Client | Small stable data |
| Paging | Pages | Infinite scroll | Browsing a feed |
| DOM | Virtualized | Full render | Printing or browser find is essential |
| Layout | HTML table | Div grid | Heavy virtualization and pinning |

## Follow-up questions

### How do you keep browser find working?

Virtualized rows are not in the DOM, so provide in-table search, or offer a paged mode that renders all rows of a page.

### How do live updates work?

Patch changed rows by id and highlight briefly. Do not re-sort under the user's cursor; show "new results" and apply on request.

### How do you make it easy to use?

Sensible defaults: `<DataTable rows={rows} columns={columns} />` works alone, and every feature is opt-in.

## 60-second recap

A **headless core** holds sort, filter, paging, selection and column state, feeding a **filter, sort, page, virtualize** pipeline. Large data moves work to the **server**, with cancelled stale requests and state in the URL. Rows and columns are **virtualized**, resizing uses CSS variables, selection supports **all matching**, and semantics follow table or grid patterns.
