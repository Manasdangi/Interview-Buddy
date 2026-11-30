## What the interviewer is testing

Design a webmail client like Gmail. It tests **large lists, a normalised cache, optimistic bulk actions, offline sync, safely displaying untrusted HTML and a keyboard-driven interface**.

## The whole flow at a glance

```flow
== Open the inbox
user | Opens the mail app
screen | Shows saved inbox at once
app | Asks "what changed since last time?"
server | Returns new and changed threads
screen | Updates the list and unread counts
== Read a mail
user | Opens a thread
server | Returns the message body
app | Cleans the HTML | Email content is not trusted
screen | Shows it inside a locked iframe | Scripts cannot run
== Archive, even offline
user | Archives three mails
screen | Removes them at once, offers Undo
app | Saves the action in a queue | ! Offline: stays queued
server | Applies it when the network returns | Rejected: mails come back
== Send
user | Writes a mail and presses Send
app | Draft is already auto-saved
screen | Shows "Undo send" for a few seconds
server | Sends after the wait | ! Fails: draft is kept
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Mailbox size? | Hundreds of thousands of messages |
| Threads or single messages? | Threaded conversations |
| Search? | Server side |
| Offline? | Read recent mail, write and queue sending |
| Attachments? | Yes, up to a size limit |

## Requirements

### Functional

- Folders or labels, thread list and thread view.
- Read, archive, delete, star and label, singly or in bulk.
- Compose, reply, drafts and undo send.
- Search.
- New mail appears automatically.

### Non-functional

- The inbox opens quickly and actions feel instant.
- Hostile email content cannot harm the user.
- Drafts are never lost.
- Fully usable from the keyboard.

### Out of scope

Mail protocols, spam detection, calendar.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    UI["Sidebar, thread list, reading pane, composer"]
    Store[("Entity store<br/>threads, messages, labels")]
    Actions["Action queue<br/>optimistic and retried"]
    Sync["Sync engine<br/>change cursor"]
    DB[("IndexedDB")]
    Frame["Sandboxed iframe<br/>message body"]
    SW["Service Worker<br/>shell and attachments"]
  end
  API["Mail API"]
  Push["Change notifications"]
  UI --> Actions --> Store --> UI
  Actions --> API
  Sync <--> API
  Push --> Sync
  Sync --> Store
  Store <--> DB
  UI --> Frame
  SW -.-> UI
```

| Part | Responsibility |
| --- | --- |
| Entity store | One copy of each thread, message and label |
| Action queue | Applies changes immediately and delivers them in order |
| Sync engine | Fetches everything that changed since a cursor |
| Sandboxed frame | Isolates the email's HTML from the application |

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  App["MailApp"] --> Side["LabelSidebar"]
  App --> Search["SearchBar"]
  App --> List["ThreadList (virtualized)"]
  App --> View["ThreadView"]
  App --> Compose["ComposerWindows"]
  List --> Toolbar["BulkToolbar"]
  List --> Row["ThreadRow"]
  View --> Msg["MessageCard"]
  Msg --> Body["SafeHtmlFrame"]
  Msg --> Files["AttachmentList"]
  Compose --> To["RecipientInput"]
  Compose --> Editor["RichTextEditor"]
```

### Optimistic actions

```mermaid
stateDiagram-v2
  [*] --> Pending : applied on screen
  Pending --> Syncing : sent to server
  Syncing --> Done : confirmed
  Syncing --> Pending : network error
  Syncing --> Reverted : rejected
  Pending --> Cancelled : undo
```

```ts
interface Action { id: string; type: 'addLabel' | 'removeLabel'; threadIds: string[]; labelId: string }

// What the screen shows = server state + actions not yet confirmed
function view(base: Record<string, Thread>, pending: Action[]) {
  return pending.reduce(applyAction, base)
}
```

Keeping pending actions **separate from server data** makes rollback trivial and stops a background sync from undoing what the user just did. Archive is simply removing the inbox label.

### Draft saving and undo send

```mermaid
stateDiagram-v2
  [*] --> Editing
  Editing --> Saving : pause in typing
  Saving --> Editing : saved
  Editing --> Holding : send pressed
  Holding --> Editing : undo
  Holding --> Sending : delay over
  Sending --> Sent
  Sending --> Editing : failed, draft kept
```

The undo delay is best held **on the server**, so closing the tab does not lose or duplicate the message.

## Data model

```ts
interface Thread { id: string; subject: string; snippet: string; participants: string[]; labelIds: string[]; unread: boolean; lastMessageAt: number; messageIds: string[] }
interface Message { id: string; threadId: string; from: Address; to: Address[]; sentAt: number; bodyHtml?: string; attachments: Attachment[] }
interface ListView { key: string; threadIds: string[]; nextCursor: string | null }   // key: label or search query
```

Lists hold **ids**. Reading a thread updates its entity, so every list shows the change.

## API design

```text
GET  /labels                          with unread counts
GET  /threads?label=inbox&cursor=
GET  /threads/{id}
POST /threads/batch-modify            { ids or query, add: [], remove: [] }
PUT  /drafts/{id}                     { version, ... }
POST /drafts/{id}/send                { delaySeconds }
GET  /changes?since=cursor            -> changed and deleted ids, new cursor
```

The **change feed** is the heart of sync: after any gap, one request says what differs. If the cursor is too old, the server asks for a full reload.

## Key flow: archiving while offline

```mermaid
sequenceDiagram
  actor U as User
  participant UI as Interface
  participant Q as Action queue
  participant D as IndexedDB
  participant A as Mail API
  U->>UI: archive three threads
  UI->>Q: add action
  Q->>D: persist
  Q-->>UI: rows removed, undo offered
  Q--xA: offline
  Note over Q,A: Connection returns
  Q->>A: batch modify with action id
  A-->>Q: confirmed
  Q->>A: get changes since cursor
  A-->>UI: new mail and updated counts
```

## Deep dives

### Displaying email HTML safely

Email is attacker-controlled input.

1. Sanitise on the server and again on the client with a maintained sanitiser: no scripts, event handlers, forms or dangerous URL schemes.
2. Render in an iframe with `sandbox`, **without** `allow-scripts`. Never combine scripts with same-origin access for this content.
3. Add a strict Content Security Policy.
4. Block remote images by default or proxy them, because they reveal when and where mail was opened.
5. Open links in a new tab without opener or referrer, and warn when link text and destination disagree.

### The thread list

Fixed row height makes virtualization easy. Keep selection by id, support shift-click ranges, and offer "select all conversations matching this search", sent to the server as a query.

### Search

Server-side with operators such as `from:`. Put the query in the URL, cancel stale requests, and search cached mail when offline with a notice that results are partial.

### Keyboard use

Single-key shortcuts for next, previous, open, archive and compose, disabled while typing, with a help dialog and a way to turn them off. Manage focus with a roving tab index so the list is one tab stop.

### Startup

Render the shell and cached inbox first, then sync. Load the editor and settings only when needed.

## Performance, accessibility and security

- Prefetch the thread under the pointer or next in the list.
- Landmarks for sidebar, list and message; announce action results with an undo button that stays long enough.
- Unread state must not rely on bold text alone.
- Cookie sessions with CSRF protection, scan attachments, serve them from a separate origin, and clear local data on logout.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Body isolation | Sandboxed iframe | Sanitised inline HTML | Only your own trusted templates |
| Sync | Change cursor | Refetch lists | Very small mailboxes |
| Actions | Optimistic queue | Wait for server | Destructive and irreversible actions |
| Storage | Recent mail in IndexedDB | None | Shared computers |
| Paging | Cursor | Page numbers | Users need numbered ranges |

## Follow-up questions

### A bulk action matches 50,000 threads. What happens?

Send the query and let the server run a job. Show progress, apply it to loaded rows at once, and sync as it completes.

### The same draft is edited on two devices. How do you handle it?

Version each draft. On a conflict keep both copies rather than discard text.

### Why sanitise twice if the iframe is sandboxed?

Defence in depth: either layer may have a flaw, and sanitising also removes tracking and layout tricks.

## 60-second recap

A **normalised store** with lists of ids, a **change-feed sync**, and an **optimistic action queue** persisted in IndexedDB so it works offline. Message bodies are **sanitised and sandboxed**, remote images controlled. Drafts autosave with versions, send can be undone, the list is virtualized and everything works from the keyboard.
