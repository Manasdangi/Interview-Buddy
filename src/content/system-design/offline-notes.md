## What the interviewer is testing

Design a notes app that works fully **without a network** and syncs across devices. It tests **local-first architecture, Service Workers, IndexedDB, a sync protocol, conflict resolution and schema migration**.

## The whole flow at a glance

```flow
== Open with no internet
user | Opens the app
app | Service Worker serves the app files
app | Reads notes from IndexedDB
screen | All notes are there
== Edit offline
user | Edits a note
app | Saves note and a pending change together | Both are saved, or neither
screen | Shows "Saved on this device"
== Internet returns
app | Pushes pending changes | Each says which version it edited
server | Accepts if nobody else changed it
app | Pulls changes made on other devices
screen | Shows "Synced"
== Same note changed twice
server | Replies "conflict" with its copy
app | Merges both with the old version | ! Same lines changed: keep both copies
server | Saves the merged note
screen | Shows the result | Nothing is lost silently
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| How long offline? | Possibly weeks |
| Shared notes? | Personal notes on several devices |
| Content? | Rich text with images |
| Amount? | Thousands of notes |
| Sensitive data? | Possibly, offer encryption |

## Requirements

### Functional

- Create, edit, delete, tag and search notes offline.
- Sync automatically when online.
- Handle changes made on two devices.
- Restore recently deleted notes.

### Non-functional

- No data loss.
- Every action completes locally without waiting.
- The app loads with no network.
- Updates to the app do not corrupt stored data.

### Out of scope

Real-time collaboration, server storage design.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Device
    UI["UI"]
    Repo["Repository layer"]
    DB[("IndexedDB<br/>notes, outbox, meta")]
    Search["Search index in worker"]
    Sync["Sync engine"]
    SW["Service Worker"]
    Cache[("Cache storage<br/>app files")]
  end
  Server["Sync API"]
  Blobs["Attachment storage"]
  UI <--> Repo <--> DB
  Repo --> Search
  Sync <--> DB
  Sync <--> Server
  Sync <--> Blobs
  SW <--> Cache
  UI -.->|app load| SW
```

The principle is **local first**: the interface reads and writes only the local database. The network is a background detail.

| Part | Responsibility |
| --- | --- |
| Service Worker | Serves the application itself offline |
| IndexedDB | The data the user works with |
| Outbox | Changes the server has not confirmed |
| Sync engine | Pushes the outbox, pulls changes, resolves conflicts |

Caching the **app** and storing the **data** are different jobs. Say so.

## Low-level design (LLD)

### Writing atomically

```ts
async function saveNote(change: Note) {
  const tx = db.transaction(['notes', 'outbox'], 'readwrite')
  tx.objectStore('notes').put({ ...change, dirty: true, updatedAt: Date.now() })
  tx.objectStore('outbox').put({
    noteId: change.id,                 // one pending entry per note, newest wins
    opId: crypto.randomUUID(),
    baseVersion: change.serverVersion, // what the edit was made on
    note: change,
  })
  await done(tx)
  scheduleSync()
}
```

One transaction means the note and its pending change are saved **together or not at all**. Save after a short typing pause and when the page is hidden.

### Sync engine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Pushing : changes or timer
  Pushing --> Pulling : outbox empty
  Pushing --> Resolving : version conflict
  Resolving --> Pushing : merged
  Pulling --> Idle : up to date
  Pushing --> Waiting : network or server error
  Pulling --> Waiting : network or server error
  Waiting --> Pushing : backoff over or online
```

```mermaid
classDiagram
  class NoteRepository {
    +save(note)
    +delete(id)
    +list(query)
    +subscribe(listener)
  }
  class SyncEngine {
    +run()
    -push()
    -pull(cursor)
  }
  class ConflictResolver {
    +merge(base, local, remote) Result
  }
  class Migrator {
    +upgrade(db, from, to)
  }
  NoteRepository --> SyncEngine
  SyncEngine --> ConflictResolver
  Migrator ..> NoteRepository
```

If the user edits again while a push is in flight, remove the outbox entry **only if its `opId` still matches** what was sent. Otherwise the newer edit would be lost.

## Data model

```ts
interface Note {
  id: string                 // generated on the device
  title: string
  body: string
  tags: string[]
  updatedAt: number          // for display, not for deciding conflicts
  serverVersion: number      // 0 until first sync
  deletedAt?: number         // tombstone
  dirty: boolean
}

interface Meta { cursor: string; deviceId: string; schemaVersion: number }
```

A **tombstone** marks deletion. Removing the record outright would let another device recreate it.

## API design

```text
POST /sync/push   { ops: [ { opId, noteId, baseVersion, note } ] }
     -> [ { opId, status: "ok", version } ,
          { opId, status: "conflict", server: { ... } } ]
GET  /sync/changes?cursor=abc&limit=200
     -> { notes, cursor, hasMore }
POST /attachments  -> signed upload URL
```

`opId` makes retries safe. The server accepts a change only if `baseVersion` matches the current version.

## Key flow: editing on two devices

```mermaid
sequenceDiagram
  participant P as Phone
  participant S as Server
  participant L as Laptop
  Note over P,L: Both have version 3
  L->>L: edit offline
  P->>S: push edit based on 3
  S-->>P: accepted, version 4
  L->>S: reconnect, push edit based on 3
  S-->>L: conflict with version 4
  L->>L: three-way merge of base, local and remote
  L->>S: push merged based on 4
  S-->>L: accepted, version 5
  P->>S: pull changes
  S-->>P: version 5
```

## Deep dives

### Conflict strategies

| Strategy | Behaviour | Risk |
| --- | --- | --- |
| Last write wins | Newest replaces | Silent data loss; device clocks are unreliable |
| Keep both | Create a conflict copy | User must tidy up |
| Three-way merge | Merge changes against the common base | Needs the base and can still conflict |
| CRDT | Automatic convergence | More complexity and metadata |

Choose **three-way merge, with a conflict copy when changes overlap**. Keep the base version of dirty notes for this. Merge tags as sets.

### Service Worker updates

Precache versioned files, serve them cache first, and fetch HTML with an update strategy. A new worker waits while old tabs are open; show "Update available" and reload on request instead of swapping code under a running page. Delete old caches on activation.

### Database migration

Use numbered upgrade steps in `onupgradeneeded`, each able to run from any older version. Close connections on `versionchange` so another tab can upgrade. Never ship a migration without testing it on old data.

### Storage limits

Browsers may evict data under pressure, and rules differ. Request persistent storage, show usage, store images as blobs with limits, and tell users that unsynced notes exist only on this device.

### When to sync

On start, on the `online` event, on visibility, after edits and on a timer. `navigator.onLine` only suggests connectivity, so trust request results. Background Sync is useful where available and cannot be the only trigger. Use a Web Lock so one tab syncs.

## Performance, accessibility and security

- Load lists from an index with titles and snippets; index search text in a worker.
- Show save and sync status in words, and announce conflicts without stealing focus.
- Sanitise note HTML, even your own data from sync.
- Local data is readable by anyone with the device profile. For sensitive notes encrypt with a key derived from a passphrase using the Web Crypto API, and explain that losing it loses the data. Clear data on logout, after warning about unsynced changes.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Approach | Local first | Online with cache | Data must always be current |
| Storage | IndexedDB | localStorage | Only tiny settings |
| Conflicts | Merge plus copy | CRDT | Live collaboration is added |
| Sync unit | Whole note | Operations | Notes are huge or highly shared |
| App updates | Prompt to reload | Take over at once | Urgent fix and no unsaved state |

## Follow-up questions

### A new device has 10,000 notes to download. How?

Pull in pages, newest first, show the app as soon as the first page is stored and save the cursor so it resumes.

### How long do you keep tombstones?

Long enough for devices that have been offline, for example some months. A device with an older cursor must do a full resync while preserving its unsynced changes.

### How do you test sync?

Simulate several clients against a fake server with reordered, repeated and failed requests, and check that all converge and no edit disappears.

## 60-second recap

**Local first**: the UI uses **IndexedDB** only, a **Service Worker** serves the app, and each save writes the note and an **outbox** entry in one transaction. A **sync engine** pushes with `opId` and base version, pulls by cursor, merges three ways, keeps conflict copies, uses **tombstones**, and handles migrations, app updates and storage limits carefully.
