## What the interviewer is testing

Design the client of a document editor where many people type at once, as in Google Docs or Notion. The centre of the question is **concurrency: how edits made at the same time merge into the same result for everyone**, plus offline editing, presence, undo and editor performance.

## The whole flow at a glance

```flow
== Open a document
user | Opens the document
app | Loads the copy saved on this device
screen | Document is ready to edit
app | Connects and says what it already has
server | Checks access, sends missing changes
== Type
user | Types a word
screen | Shows it at once | No waiting for the network
app | Saves the change on the device
app | Sends the change over WebSocket | ! Offline: keep editing, sync later
server | Stores it and sends it to others
== Others edit at the same time
server | Delivers another person's change
app | Merges it (CRDT) | Everyone ends with the same text
screen | Updates the text and their cursor
== Back online
app | Both sides swap only what is missing
screen | Shows "All changes saved"
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Plain or rich text? | Rich text: headings, lists, bold, links, images |
| How many editors per document? | Typically under 50, hundreds may view |
| Offline editing? | Yes |
| Comments and version history? | Both, history at a basic level |
| Is there a central server? | Yes |

## Requirements

### Functional

- Edit rich text with several people at once.
- See others' cursors and selections.
- Work offline and merge on reconnect.
- Undo only your own changes.
- Restore earlier versions.

### Non-functional

- Typing is applied locally with no network wait.
- All copies **converge** to the same content.
- No lost edits after a crash or reload.
- Large documents remain responsive.

### Out of scope

Spreadsheets, drawing, server infrastructure sizing.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    View["Editor view"]
    Model["Document model<br/>structured tree"]
    Collab["Collaboration engine<br/>CRDT or OT"]
    Local[("IndexedDB<br/>snapshot and updates")]
    Presence["Presence<br/>cursors and names"]
    Net["WebSocket provider"]
  end
  Server["Collaboration server<br/>auth, relay, ordering"]
  Log[("Update log and snapshots")]
  View -->|user input| Model
  Model --> Collab
  Collab -->|remote changes| Model --> View
  Collab <--> Local
  Collab <--> Net <--> Server <--> Log
  Presence <--> Net
  Presence --> View
```

| Part | Responsibility |
| --- | --- |
| Editor view | Renders the model and turns input events into transactions |
| Document model | A schema-checked tree: blocks containing text with marks |
| Collaboration engine | Turns local transactions into shareable updates and merges remote ones |
| Local storage | Saves updates immediately, enabling offline work |
| Presence | Short-lived information that is never part of the document |
| Server | Checks permission, broadcasts updates, persists them |

Build on a proven editor core (for example ProseMirror or Lexical) and a proven sync library (for example Yjs or Automerge). Writing either from scratch is a very large job, and saying so is a good answer, **provided you can explain how they work**.

### The core problem: concurrent edits

Both users see `CAT`. Alice inserts `S` at position 3. Bob inserts `H` at position 1. If each simply applies the other's "insert at position N", the results can differ.

```mermaid
sequenceDiagram
  participant A as Alice
  participant B as Bob
  Note over A,B: Both start with CAT
  A->>A: insert S at 3, sees CATS
  B->>B: insert H at 1, sees CHAT
  A->>B: insert S at 3
  B->>A: insert H at 1
  Note over A: CATS plus H at 1 gives CHATS
  Note over B: CHAT plus S at 3 gives CHAST, which is wrong
```

Two families of solutions exist.

#### Operational transformation (OT)

A central server puts operations in order. A client **transforms** an incoming operation against ones it has not seen: Bob must shift Alice's insert from position 3 to 4 because his insert came before it.

```ts
function transformInsert(a: Insert, b: Insert): Insert {
  // Move a to the right if b was inserted before it. Ties are broken by site id.
  const bFirst = b.position < a.position || (b.position === a.position && b.site < a.site)
  return bFirst ? { ...a, position: a.position + b.text.length } : a
}
```

#### Conflict-free replicated data types (CRDT)

Every character gets a **permanent unique id** and is positioned relative to its neighbours, not by a number. "Insert H after the id of C" means the same thing on every replica, in any order. Deletes mark characters as removed.

```mermaid
flowchart LR
  C["C (A:1)"] --> H["H (B:1)<br/>after A:1"]
  H --> A["A (A:2)"]
  A --> T["T (A:3)"]
  T --> S["S (A:4)<br/>after A:3"]
```

| | OT | CRDT |
| --- | --- | --- |
| Needs a central order | Usually yes | No |
| Offline and peer to peer | Harder | Natural |
| Correctness | Transform functions are subtle | Guaranteed by the data structure |
| Memory | Small | Extra metadata and tombstones |

For this design choose a **CRDT**, mainly because offline editing is required.

## Low-level design (LLD)

```mermaid
classDiagram
  class Editor {
    +dispatch(transaction)
    +render()
  }
  class SharedDocument {
    +applyLocal(transaction) Update
    +applyRemote(update)
    +encodeStateVector() Bytes
    +diffSince(vector) Update
  }
  class Persistence {
    +append(update)
    +load() SharedDocument
    +compact()
  }
  class Provider {
    +connect(docId)
    +broadcast(update)
    +setAwareness(state)
  }
  class UndoManager {
    +undo()
    +redo()
  }
  Editor --> SharedDocument
  SharedDocument --> Persistence
  SharedDocument --> Provider
  UndoManager --> SharedDocument
```

### Connection states

```mermaid
stateDiagram-v2
  [*] --> LoadingLocal
  LoadingLocal --> Offline : no network
  LoadingLocal --> Syncing : connected
  Offline --> Syncing : network returns
  Syncing --> Live : differences exchanged
  Live --> Offline : disconnected
```

Show this state to the user ("Saved on this device", "Syncing", "All changes saved"). Trust depends on it.

## Data model

```ts
type Block = { id: string; type: 'paragraph' | 'heading' | 'listItem' | 'image'; attrs: object; content: TextRun[] }
type TextRun = { text: string; marks: Array<'bold' | 'italic' | { link: string }> }

interface CharId { client: number; clock: number }

// Never stored in the document
interface Awareness { userId: string; name: string; color: string; anchor: CharId; head: CharId }
```

Cursors point to **character ids**, so they stay attached to the right letter while text is inserted before them.

## API design

```text
GET  /docs/{id}                 -> metadata, role, latest snapshot URL
WS   /docs/{id}/sync            -> binary messages
       sync-step-1 { stateVector }     "this is what I have"
       sync-step-2 { update }          "here is what you are missing"
       update      { update }          live changes
       awareness   { states }          cursors, expires if silent
GET  /docs/{id}/versions
POST /docs/{id}/versions/{v}/restore
```

A **state vector** lists the latest change seen from each client, so reconnecting transfers only the difference.

## Key flow: edit, go offline, reconnect

```mermaid
sequenceDiagram
  actor U as User
  participant D as Shared document
  participant L as IndexedDB
  participant S as Server
  U->>D: type
  D->>L: save update
  D--xS: network is down
  U->>D: keep typing
  D->>L: save updates
  Note over D,S: Network returns
  D->>S: my state vector
  S-->>D: updates you are missing
  S->>D: server state vector
  D->>S: updates you are missing
  D-->>U: merged document
```

## Deep dives

### Rendering a large document

Editors manage a `contenteditable` surface and keep the model as the truth: read user intent from `beforeinput` events, update the model, then patch only changed blocks. For very long documents use `content-visibility` per block or paginate. Full virtualization is difficult because selection, find and spell check expect real DOM.

### Undo that respects others

Global undo would remove a colleague's sentence. Track the **origin** of each change and undo only your own, by creating the inverse operation against the current document. Group keystrokes typed close together into one step.

### Presence

Send cursor positions throttled to roughly 20 times a second at most, expire users who go silent, and draw cursors in an overlay layer so they do not disturb the text DOM. With hundreds of viewers, show a count instead of every cursor.

### Persistence and size

Append small updates, then periodically **compact** them into a snapshot. Tombstones accumulate in CRDTs; libraries compress runs of characters typed together, and old history can be garbage collected if you give up unlimited undo.

### Intent is not guaranteed

Convergence means everyone sees the same thing, not that it is what people meant. Two users changing the same heading level produce one winner. Structured conflicts such as moving a block while someone edits it need schema rules, and comments plus presence help people avoid collisions.

## Performance, accessibility and security

- Keep keystroke handling well within a frame; run heavy work such as export or spell analysis in a worker.
- Use native editing behaviour for selection and input methods, and test IME composition with remote changes arriving.
- Provide keyboard shortcuts, a toolbar with `role="toolbar"`, and announcements that are not noisy when others edit.
- **Sanitise pasted HTML** against the schema; it is the biggest injection risk.
- Check permission on the server for every connection and update; a viewer's client can be modified to send edits.
- Encrypt in transit, and clear local copies on logout for shared machines.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Merging | CRDT | OT | Always online, central server, memory is tight |
| Transport | WebSocket | WebRTC peer to peer | Privacy or no server relay, with a few peers |
| Editor | contenteditable framework | Canvas rendering | You need pixel-exact layout and can rebuild accessibility |
| Locking | None | Lock per block | Concurrent edits are rare and clarity matters more |
| Saving | Continuous | Save button | Review workflows need explicit publishing |

## Follow-up questions

### Why not just "last write wins" for the whole document?

It silently discards other people's work. It is acceptable only for small independent fields, such as a document title.

### How would you add comments?

Anchor each comment to a start and end character id, store the thread separately, and mark it orphaned if the text is deleted.

### How do version history and restore work?

Keep periodic snapshots with authors and times. Restoring creates **new changes** that make the document match the old snapshot, so history is never rewritten.

## 60-second recap

An editor view over a **structured model**, synced through a **CRDT** so concurrent and offline edits **converge** without waiting for the server. Updates are saved to **IndexedDB** first and exchanged using state vectors over a WebSocket. **Presence** is separate and temporary, undo is per user, the server enforces permissions, and pasted content is sanitised. OT is the alternative when a central server orders everything.
