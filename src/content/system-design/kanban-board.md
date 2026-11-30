## What the interviewer is testing

Design a task board like Trello or Jira: columns of cards that can be dragged, edited by a team at once. It tests **drag and drop, ordering, optimistic updates, real-time sync, conflicts and accessible alternatives to dragging**.

## The whole flow at a glance

```flow
== Open the board
user | Opens a board
server | Returns columns, cards and event number
screen | Shows the board
app | Subscribes to live changes
== Drag a card
user | Drags a card to "Done" | Keyboard and menu work too
screen | Card follows the pointer
user | Drops it
app | Gives it a rank between its neighbours | Only this one card changes
screen | Shows the new place at once
app | Sends the move to the server
server | Checks permission and gives it an order | ! Rejected: card moves back
== Teammates see it
server | Broadcasts the change to everyone
app | Applies changes in order | ! Missed some: fetch the gap
screen | Card moves on their screen too
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Board size? | Up to about 2,000 cards |
| Real-time collaboration? | Yes |
| Offline? | Brief disconnects only |
| Touch devices? | Yes |
| Permissions? | Viewer and editor |

## Requirements

### Functional

- Show columns and cards.
- Create, edit and delete cards and columns.
- Drag cards within and between columns.
- See others' changes live.
- Filter and open card details.

### Non-functional

- Dragging is smooth.
- A move appears instantly and survives concurrent moves.
- Order is the same for everyone.
- Everything can be done without a mouse.

### Out of scope

Workflow automation, reporting, notifications.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    Board["Board view"]
    DnD["Drag and drop controller"]
    Store[("Normalised store")]
    Pending["Pending mutations"]
    Live["Live channel"]
  end
  API["Board API"]
  DB[("Database")]
  Hub["Real-time hub"]
  Board --> DnD --> Pending
  Pending --> Store --> Board
  Pending --> API --> DB
  API --> Hub --> Live --> Store
```

| Part | Responsibility |
| --- | --- |
| Normalised store | Cards and columns by id |
| Drag controller | Tracks the pointer and decides the drop position |
| Pending mutations | Optimistic changes on top of confirmed data |
| Live channel | Applies other people's changes in order |

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Page["BoardPage"] --> Bar["FilterBar"]
  Page --> Board["Board"]
  Page --> Modal["CardDetails (route)"]
  Board --> Column["Column"]
  Column --> Header["ColumnHeader"]
  Column --> List["CardList (virtualized if long)"]
  Column --> Add["AddCard"]
  List --> Card["CardTile"]
  List --> Gap["DropPlaceholder"]
  Board --> Overlay["DragOverlay"]
```

### Ordering with ranks

Integer positions force renumbering the whole column on each move. Instead give every card a **sortable rank** and place a moved card between its neighbours.

```mermaid
flowchart TB
  subgraph Before["Before"]
    direction LR
    A1["A: a0"] --- B1["B: a1"] --- C1["C: a2"] --- D1["D: a3"]
  end
  subgraph After["After moving D between A and B"]
    direction LR
    A2["A: a0"] --- D2["D: a0V<br/>(only change)"] --- B2["B: a1"] --- C2["C: a2"]
  end
  Before --> After
```

Only the moved card changes. Use **fractional indexing with strings** (a tested library), because repeatedly averaging floating point numbers runs out of precision. If two people insert at the same spot, ties are broken by card id.

```ts
function moveCard(state: Board, cardId: string, toColumn: string, beforeId?: string, afterId?: string) {
  const rank = rankBetween(
    beforeId ? state.cards[beforeId].rank : null,
    afterId ? state.cards[afterId].rank : null,
  )
  return { type: 'card.move', cardId, columnId: toColumn, rank, mutationId: crypto.randomUUID() }
}
```

The server may recompute the rank from neighbour ids, which protects against stale clients.

### Drag life cycle

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Armed : pointer down
  Armed --> Dragging : moved past threshold or long press
  Armed --> Idle : released, treat as click
  Dragging --> Dropping : release on target
  Dragging --> Cancelled : escape or outside
  Dropping --> Idle : optimistic move
  Cancelled --> Idle : animate back
```

### How dragging works

- Use **pointer events**. The native HTML drag and drop API has uneven touch behaviour and limited styling.
- Move a copy in an overlay with `transform`, updated once per frame, without React state per pixel.
- Measure column and card rectangles at drag start; update on scroll.
- The drop index is where the pointer crosses a card's middle.
- Auto-scroll when near an edge.

In practice a maintained library handles much of this; explain these mechanics anyway.

## Data model

```ts
interface Card { id: string; columnId: string; rank: string; title: string; assigneeIds: string[]; version: number }
interface Column { id: string; rank: string; title: string; limit?: number }
interface Board { id: string; seq: number; columns: Record<string, Column>; cards: Record<string, Card> }
```

Column contents are **derived** by filtering and sorting, with memoisation, so a card cannot appear in two columns.

## API design

```text
GET    /boards/{id}                          -> snapshot with seq
POST   /boards/{id}/cards
PATCH  /cards/{id}            { version, title }
POST   /cards/{id}/move       { columnId, beforeId, afterId, mutationId }
WS     /boards/{id}/events    -> { seq, type, payload, mutationId }
GET    /boards/{id}/events?after=seq
```

Moves are a **separate command** from edits, so renaming a card does not conflict with someone moving it.

## Key flow: two people move cards

```mermaid
sequenceDiagram
  actor A as Asha
  actor B as Ben
  participant S as Server
  A->>A: move card to Done, shown at once
  B->>B: move same card to Review
  A->>S: move to Done
  S-->>A: event 41, Done
  S-->>B: event 41, Done
  B->>S: move to Review
  S-->>A: event 42, Review
  S-->>B: event 42, Review
  Note over A,B: Both show Review, the last accepted move
```

The server orders events. A client applies them to confirmed state, then replays its own pending mutations on top. An echo with a matching `mutationId` removes the pending item.

## Deep dives

### Conflicts

Last accepted move wins, with a brief highlight so people notice. For text fields use versions and show both values on conflict. A deleted card receiving an edit is reported to the editor.

### Reconnect

Ask for events after the last sequence. If too many were missed, reload the snapshot and replay pending mutations. Do not apply events out of order: buffer and fetch the gap.

### Remote changes during a drag

Do not reflow the area under the user's pointer unexpectedly. Apply changes to data, keep measurements updated, and cancel with a message if the dragged card was deleted.

### Large boards

Memoise cards, subscribe each column to its own ids, virtualize long columns while keeping the dragged item and drop area mounted, and load card details on demand.

## Performance, accessibility and security

- A keyboard path: pick up with space, move with arrows, drop with space, cancel with escape, with each step announced. Also offer a "Move to" menu, which satisfies users who cannot drag.
- Use lists with headings per column; show focus clearly and restore it after moves.
- Touch: long press to drag so scrolling still works; set `touch-action` appropriately.
- Check permission on every mutation and subscription; sanitise descriptions.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Order | Fractional rank | Integer positions | One user and small lists |
| Updates | Optimistic | Wait for server | Moves trigger costly workflows |
| Conflicts | Server order | CRDT | Heavy offline editing |
| Dragging | Pointer events or library | Native drag and drop | Dragging files from the desktop |
| Transport | WebSocket | SSE | Clients only need to receive |

## Follow-up questions

### Ranks keep getting longer. What then?

Rebalance the column on the server when a rank passes a length limit and send the new ranks as one event.

### How would you add undo?

Record the inverse command with previous column and neighbours, and send it as a new mutation if the card still exists.

### How do you enforce a work-in-progress limit?

Warn in the client and enforce on the server. A rejected move rolls back with an explanation.

## 60-second recap

A **normalised store** with derived columns, **pointer-based dragging** with an overlay, and **fractional ranks** so one move changes one card. Moves apply **optimistically**, the server assigns event order, clients replay pending changes and fill gaps after reconnecting, and keyboard and menu alternatives make dragging accessible.
