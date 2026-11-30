## What the interviewer is testing

Design a search box that suggests results while the user types, such as on Google, Amazon or a user picker. It is small enough to design completely, so expect depth: **timing, race conditions, caching, component API design and accessibility**.

## The whole flow at a glance

```flow
== Typing
user | Types "re" in the search box
app | Waits for a short pause (debounce) | No request on every key
app | Checks the cache for "re" | Found: show it, skip the server
app | Sends the request | ! Fails: show error and Retry
== User keeps typing
user | Types one more letter: "rea"
app | Cancels the old "re" request | An old answer can never overwrite
app | Sends a request for "rea"
server | Returns the top suggestions
app | Saves them in the cache
screen | Shows the list, highlights the match | Empty result: says "No matches"
== Choosing
user | Presses arrow keys, then Enter
screen | Moves the highlight | Focus stays in the input
app | Selects it and tells the page
screen | Closes the list | Escape or outside click closes too
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| A product search box or a reusable component? | A reusable component used by many teams |
| What do results look like? | Text rows, optionally with an image and group headings |
| Local data or remote? | Remote, with the option to supply local data |
| What happens on selection? | A callback; the host page decides |
| Recent searches? | Yes, shown when the box is empty |
| How fast should it feel? | Results visible within a couple of hundred milliseconds of pausing |

## Requirements

### Functional

- Show suggestions for the current text, including loading, empty and error states.
- Choose a suggestion with mouse, touch or keyboard.
- Close on Escape, selection or leaving the component.
- Let the host customise how a row looks and where data comes from.

### Non-functional

- Never show results that belong to older text.
- Avoid a request per keystroke.
- Meet the ARIA combobox pattern.
- Small bundle, no layout shift, works inside forms.

### Out of scope

Spelling correction and ranking, which belong to the search service.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Component["Autocomplete component"]
    Input["Input field"]
    Controller["Controller<br/>state machine"]
    Popup["Suggestion list"]
    Scheduler["Debouncer"]
    Cache[("Query cache<br/>LRU with expiry")]
    Source["Data source adapter"]
  end
  Recent[("Recent searches<br/>localStorage")]
  API["Suggestion API"]
  CDN["CDN / edge cache"]
  Input -->|text and keys| Controller
  Controller --> Scheduler --> Cache
  Cache -->|miss| Source --> CDN --> API
  Source -->|results| Cache
  Cache -->|results| Controller
  Controller --> Popup
  Controller <--> Recent
```

| Part | Responsibility |
| --- | --- |
| Input field | Plain controlled input that reports text, keys and focus |
| Controller | Owns open state, active index, current query and status |
| Debouncer | Waits for a short pause before searching |
| Query cache | Returns earlier answers instantly, so deleting characters is free |
| Data source adapter | A function the host provides: text in, results out, cancellable |
| Suggestion list | Presents results and the highlighted row |

Keeping the data source behind an interface makes the same component work with REST, GraphQL, or a local array.

## Low-level design (LLD)

### Public API

```tsx
interface AutocompleteProps<T> {
  label: string
  source: (query: string, signal: AbortSignal) => Promise<T[]>
  getKey: (item: T) => string
  getText: (item: T) => string
  onSelect: (item: T) => void
  renderItem?: (item: T, state: { active: boolean; query: string }) => React.ReactNode
  minChars?: number        // default 2
  debounceMs?: number      // default 200
  cacheTtlMs?: number      // default 60_000
}
```

Offer a **headless hook** (`useAutocomplete`) that returns state and prop getters, plus a styled component built on it. Teams with unusual designs use the hook and keep the behaviour.

### Classes

```mermaid
classDiagram
  class AutocompleteController {
    -State state
    -AbortController inFlight
    +setQuery(text)
    +move(step)
    +selectActive()
    +close()
    +subscribe(listener)
  }
  class QueryCache {
    -Map entries
    -int capacity
    +get(query) Entry
    +set(query, items)
  }
  class DataSource {
    <<interface>>
    +search(query, signal) Promise
  }
  AutocompleteController --> QueryCache
  AutocompleteController --> DataSource
```

### State machine

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Recent : focus with empty input
  Closed --> Waiting : type
  Recent --> Waiting : type
  Waiting --> Waiting : type again
  Waiting --> Loading : pause elapsed and cache miss
  Waiting --> Results : cache hit
  Loading --> Results : data
  Loading --> Empty : no matches
  Loading --> Error : request failed
  Results --> Waiting : type
  Empty --> Waiting : type
  Error --> Loading : retry
  Results --> Closed : select or Escape
```

### Debounce, cancel and cache together

```ts
let timer: ReturnType<typeof setTimeout>
let inFlight: AbortController | null = null

function setQuery(raw: string) {
  const query = raw.trim().toLowerCase()
  update({ input: raw, activeIndex: -1 })
  clearTimeout(timer)
  inFlight?.abort()                       // the old answer is no longer wanted
  if (query.length < minChars) return update({ status: 'idle', items: [] })

  const hit = cache.get(query)
  if (hit) return update({ status: hit.length ? 'results' : 'empty', items: hit })

  timer = setTimeout(async () => {
    const controller = (inFlight = new AbortController())
    update({ status: 'loading' })          // keep old rows on screen
    try {
      const items = await source(query, controller.signal)
      if (controller.signal.aborted) return
      cache.set(query, items)
      update({ status: items.length ? 'results' : 'empty', items })
    } catch {
      if (!controller.signal.aborted) update({ status: 'error' })
    }
  }, debounceMs)
}
```

### LRU cache

```ts
class QueryCache<T> {
  private entries = new Map<string, { items: T[]; expires: number }>()
  constructor(private capacity = 50, private ttl = 60_000) {}

  get(key: string) {
    const entry = this.entries.get(key)
    if (!entry || entry.expires < Date.now()) {
      this.entries.delete(key)
      return null
    }
    this.entries.delete(key)               // re-insert to mark as recently used
    this.entries.set(key, entry)
    return entry.items
  }

  set(key: string, items: T[]) {
    this.entries.delete(key)
    this.entries.set(key, { items, expires: Date.now() + this.ttl })
    if (this.entries.size > this.capacity) {
      this.entries.delete(this.entries.keys().next().value!)
    }
  }
}
```

A JavaScript `Map` remembers insertion order, so the first key is the least recently used one.

## Data model

```ts
interface State<T> {
  input: string            // exactly what is in the box
  status: 'idle' | 'loading' | 'results' | 'empty' | 'error'
  items: T[]
  activeIndex: number      // -1 means the text field itself
  open: boolean
}

interface Suggestion { id: string; text: string; group?: string; imageUrl?: string; matches?: Array<[number, number]> }
```

## API design

```text
GET /suggest?q=lap&limit=8&locale=en-IN

200 OK
Cache-Control: public, max-age=60
{ "query": "lap", "items": [ { "id": "p1", "text": "laptop", "matches": [[0, 3]] } ] }
```

- Use `GET` so browsers and CDNs can cache popular prefixes.
- Echo the `query` so the client can verify what the answer belongs to.
- Return match ranges so the client highlights without guessing.
- Cap `limit`; rate limit per client and handle `429` by backing off.
- Do not publicly cache personalised results.

## Key flow: the race condition

```mermaid
sequenceDiagram
  actor U as User
  participant C as Controller
  participant S as Server
  U->>C: types "re"
  C->>S: GET q=re
  U->>C: types "rea"
  C--xS: abort the "re" request
  C->>S: GET q=rea
  S-->>C: results for "rea"
  Note over C,S: A late "re" response is ignored because it was aborted
  C-->>U: show results for "rea"
```

Without this, a slow answer for "re" can arrive after "rea" and overwrite it. Debouncing alone does **not** fix that, because two debounced requests can still finish out of order.

## Deep dives

### Debounce or throttle?

**Debounce** waits until typing pauses, which suits search. **Throttle** fires at most once per interval, which suits continuous updates such as scrolling. A delay around 150 to 300 ms is typical; tune it with real data. Skip the delay for cache hits and pasted text if you want it to feel sharper.

### Input methods

Users typing Chinese, Japanese or Korean compose characters before committing them. Listen for `compositionstart` and `compositionend` and avoid searching mid-composition or treating Enter (which confirms a character) as a selection.

### Accessibility

```text
<label for="q">Search products</label>
<input id="q" role="combobox" aria-expanded="true" aria-controls="list"
       aria-autocomplete="list" aria-activedescendant="opt-2" autocomplete="off">
<ul id="list" role="listbox">
  <li id="opt-2" role="option" aria-selected="true">laptop stand</li>
</ul>
<div role="status">8 suggestions available</div>
```

- **Focus stays in the input.** `aria-activedescendant` tells the screen reader which option is highlighted.
- Down and Up move, Enter selects, Escape closes (a second Escape may clear), Tab leaves normally.
- Select on `pointerdown` handling that does not blur the input first, or the popup closes before the click lands.
- Announce result counts through a live region, and scroll the active option into view.

### Showing results well

- Keep previous results visible while loading to prevent flicker; dim them or show a thin progress bar.
- Highlight matched text by splitting strings into elements, never by injecting HTML.
- Position the popup with enough room, flipping upward near the bottom; render it in a portal if a parent clips overflow.
- On mobile, a full-screen search view often works better than a tiny dropdown.

### Very large lists

Suggestions should be few. If the same component is a picker with thousands of options, virtualize the list and still set `aria-setsize` and `aria-posinset`.

## Performance, accessibility and security

- Ship the core behaviour small; lazy load rich row renderers.
- Open a connection early (`preconnect`) to the suggestion host.
- Fixed row heights avoid shifting.
- Treat suggestion text as untrusted: it may contain other users' content.
- Do not store sensitive searches in recent history; give a clear-history control.
- Never put secrets in the query string, and remember that logs keep URLs.
- Measure time from pause to results, error rate, and how often a suggestion is chosen.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Search data | Remote API | Ship the list to the client | The list is small and changes rarely |
| Stale answers | Abort the request | Compare a sequence number | The transport cannot be cancelled |
| Cache | In-memory LRU | `IndexedDB` | Offline suggestions are required |
| API shape | Headless hook plus component | Component only | One team, one design |
| While loading | Keep old rows | Clear and show spinner | Old rows would be dangerous to select |

## Follow-up questions

### How would you suggest from a local list of 100,000 items?

Build a trie or a sorted array with binary search for prefixes, run it in a Web Worker, and return only the top matches.

### How do you support grouped results from two services?

Let the source return groups, or query both and render each group as it arrives in a fixed order so rows do not jump. Keyboard movement treats all options as one sequence.

### The API is slow. What can the client do?

Cache, prefetch popular prefixes, show recent and local matches immediately, and set a timeout with a retry. Filtering a cached shorter prefix is only safe if the server returned the complete result set for it.

### How do you test it?

Unit test the state machine with fake timers, test out-of-order responses explicitly, and run keyboard and screen-reader checks on the real DOM.

## 60-second recap

A **combobox** with a controller owning a small state machine. **Debounce** input, check an **LRU cache**, **abort** the previous request, and accept only answers for the current text. Take data through a cancellable **source function** and expose a headless hook. Keep focus in the input with `aria-activedescendant`, handle IME composition, show loading, empty and error states, and never render suggestions as HTML.
