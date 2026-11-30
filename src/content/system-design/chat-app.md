## What the interviewer is testing

Design the web client of a messaging product: a conversation list, a message thread, sending, delivery and read states, typing indicators and presence. The hard parts are **real-time transport, ordering, reliability on bad networks, local persistence and long scrolling histories**.

## The whole flow at a glance

```flow
== Open the app
user | Opens the chat app
screen | Shows saved chats at once | Read from the device, no blank screen
app | Opens one WebSocket | Tells the last message number it has
server | Sends only missed messages
== Send a message
user | Types "hello" and presses Send
app | Saves it in an outbox | Gives it a unique clientId
screen | Shows the bubble as "sending" | The user does not wait
app | Sends it over the socket | ! Offline: stays in the outbox, sent later
server | Saves it and gives it an order number | Same clientId again is ignored
screen | Tick changes to "sent"
== The friend receives and reads it
server | Pushes the message to the friend
app | Merges it in order | ! Number skipped: fetch the missing ones
screen | Friend sees the new message
user | Friend opens the chat
server | Tells the sender it was read | Tick changes to "read"
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| One-to-one, groups, or both? | Both, groups up to a few hundred members |
| Message types? | Text, images and files |
| Must it work offline? | Read recent chats and queue outgoing messages |
| Several devices or tabs? | Yes, all must stay in step |
| End-to-end encryption? | Discuss it, but design without it first |
| History size? | Years of messages per user |

## Requirements

### Functional

- List conversations ordered by latest activity, with unread counts.
- Send and receive messages in real time.
- Show sending, sent, delivered, read and failed states.
- Load older history on scroll.
- Typing indicator and online presence.

### Non-functional

- No lost or duplicated messages.
- Messages in a conversation appear in one consistent order for everyone.
- The app opens instantly from local data.
- Reconnects by itself after sleep or network changes.

### Out of scope

Voice and video calls, message search ranking, server storage design.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    UI["UI: conversation list, thread, composer"]
    Store[("Memory store")]
    Sync["Sync engine<br/>ordering, acks, retries"]
    DB[("IndexedDB<br/>messages and outbox")]
    Socket["Connection manager<br/>WebSocket, heartbeat, backoff"]
    Rest["HTTP client<br/>history and uploads"]
  end
  Gateway["WebSocket gateway"]
  Chat["Chat service"]
  Files["File storage and CDN"]
  UI <--> Store
  Store <--> Sync
  Sync <--> DB
  Sync <--> Socket
  Sync <--> Rest
  Socket <--> Gateway <--> Chat
  Rest --> Chat
  Rest --> Files
```

| Part | Responsibility |
| --- | --- |
| Connection manager | One socket, authentication, heartbeats, reconnect with backoff |
| Sync engine | The brain: assigns client ids, waits for acknowledgements, fills gaps, merges |
| IndexedDB | Durable copy of recent chats and everything not yet sent |
| Memory store | What the screen is showing now |
| HTTP client | Paged history and large uploads, which do not belong on the socket |

The UI **only reads the store**. It never talks to the socket directly, so offline and online look the same to components.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  App["ChatApp"] --> Sidebar["ConversationList (virtualized)"]
  App --> Thread["ThreadView"]
  Sidebar --> Row["ConversationRow"]
  Thread --> Header["ThreadHeader with presence"]
  Thread --> Messages["MessageList (reverse virtualized)"]
  Thread --> Typing["TypingIndicator"]
  Thread --> Composer["Composer"]
  Messages --> Day["DaySeparator"]
  Messages --> Bubble["MessageBubble"]
  Bubble --> Status["DeliveryStatus"]
  Composer --> Attach["AttachmentPicker"]
```

### Message life cycle

```mermaid
stateDiagram-v2
  [*] --> Queued : user presses send
  Queued --> Sending : connection open
  Sending --> Sent : server ack
  Sending --> Queued : socket closed
  Sending --> Failed : rejected or retries used up
  Failed --> Queued : user retries
  Sent --> Delivered : recipient device received
  Delivered --> Read : recipient opened it
  Read --> [*]
```

Status only moves forward. A late "delivered" event must not downgrade a message that is already "read".

### Connection manager

```ts
class Connection {
  private socket: WebSocket | null = null
  private attempt = 0

  open() {
    this.socket = new WebSocket(url)
    this.socket.onopen = () => {
      this.attempt = 0
      this.send({ type: 'resume', cursors: sync.lastSeqPerChat() })
      sync.flushOutbox()
    }
    this.socket.onmessage = (event) => sync.receive(JSON.parse(event.data))
    this.socket.onclose = () => {
      const base = Math.min(30_000, 1000 * 2 ** this.attempt++)
      setTimeout(() => this.open(), base / 2 + Math.random() * (base / 2))
    }
  }
}
```

Exponential backoff with **random jitter** stops thousands of clients reconnecting in the same instant after a server restart. A heartbeat detects connections that look open but are dead, which is common after a laptop sleeps.

## Data model

```mermaid
erDiagram
  CONVERSATION ||--o{ MESSAGE : contains
  CONVERSATION }o--o{ USER : includes
  USER ||--o{ MESSAGE : sends
  MESSAGE ||--o{ ATTACHMENT : carries
```

```ts
interface Message {
  clientId: string          // made on the device, never changes
  serverId?: string
  conversationId: string
  seq?: number              // per-conversation order assigned by the server
  senderId: string
  body: string
  createdAt: number
  status: 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed'
}

interface Conversation {
  id: string
  memberIds: string[]
  lastSeq: number
  readUpTo: number          // unread = messages from others with seq above this
  preview: string
}
```

**IndexedDB stores:** `messages` keyed by `clientId` with an index on `[conversationId, seq]`, `outbox` keyed by `clientId`, and `conversations` keyed by `id`.

## API design

Socket events, each with a `type` and an id:

| Direction | Event | Payload |
| --- | --- | --- |
| Client to server | `message.send` | `clientId`, `conversationId`, `body` |
| Server to client | `message.ack` | `clientId`, `serverId`, `seq`, `createdAt` |
| Server to client | `message.new` | Full message with `seq` |
| Both | `receipt` | `conversationId`, `type`, `upToSeq` |
| Both | `typing` | `conversationId`, short expiry |
| Server to client | `presence` | `userId`, `status` |

HTTP:

```text
GET  /conversations?cursor=
GET  /conversations/{id}/messages?beforeSeq=900&limit=50
GET  /conversations/{id}/messages?afterSeq=950        # fill a gap
POST /uploads                                         # signed upload URL
```

Receipts say "read up to sequence 950" rather than one event per message, which matters in busy groups.

## Key flow: sending a message

```mermaid
sequenceDiagram
  actor A as Sender
  participant C as Sync engine
  participant D as IndexedDB
  participant S as Server
  participant B as Recipient
  A->>C: send "hello"
  C->>D: save message and outbox entry
  C-->>A: show bubble as queued
  C->>S: message.send with clientId
  S->>S: dedupe by clientId and assign seq
  S-->>C: message.ack with seq
  C->>D: mark sent, remove from outbox
  S->>B: message.new
  B-->>S: receipt delivered
  S-->>C: receipt delivered
```

If the ack is lost, the client sends again with the **same clientId** and the server returns the original result. That gives at-least-once sending with exactly-once appearance.

## Deep dives

### WebSocket, SSE or polling?

Chat sends a lot in both directions, so WebSocket fits. Keep an HTTP long-polling fallback for networks that block it. Alternatively SSE for receiving plus HTTP POST for sending works well and is simpler to load balance, at the cost of a request per message.

### Ordering and gaps

Client clocks are unreliable, so the **server sequence number** defines order. Pending messages show at the bottom until they get a number. When a client sees `seq` 953 after 950, it knows two are missing and fetches them. On reconnect it sends its last sequence per conversation and receives what it missed.

### Many tabs

Ten tabs should not mean ten sockets. Elect one **leader** tab using the Web Locks API; it owns the connection and writes to IndexedDB, then tells others through `BroadcastChannel`. When it closes, the lock frees and another tab takes over. A `SharedWorker` is an alternative where supported.

### Long histories

The list starts at the bottom and grows upward:

- Virtualize with measured, variable heights.
- When older messages are prepended, keep the view still by adding the new height to `scrollTop` (or use a column-reverse layout, being careful with reading order).
- Auto-scroll to new messages only if the user is already near the bottom; otherwise show a "new messages" button.
- Jumping to a quoted message loads a window around its sequence number.

### Offline and storage limits

Browsers can evict storage and quotas vary. Keep a bounded window per conversation, drop old media first, request persistent storage if the user wants it, and treat the server as the source of truth. The Service Worker can show the app shell offline.

### End-to-end encryption

Keys are generated on the device and messages encrypted before sending, normally with an established protocol such as the Signal protocol. The server then cannot read content, so search and previews must happen on the client, and new devices need a way to receive history and keys. On the web, the delivered JavaScript must also be trusted.

## Performance, accessibility and security

- Open from IndexedDB first, then sync, so there is no blank screen.
- Batch bursts of incoming messages into one render per frame.
- Throttle typing events and expire them after a few seconds without updates.
- The message list can be a polite live region for the open chat, but avoid announcing history loads. Keep focus in the composer after sending.
- Sanitise any rich text; turn links into anchors from parsed URLs only; add `rel="noopener noreferrer"`.
- Authenticate the socket with a short-lived ticket, not a long-lived token in the URL.
- Check file type and size on the server, and serve user files from a separate origin.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Transport | WebSocket | SSE plus POST | Sending is rare or sockets are hard to operate |
| Order | Server sequence | Client timestamps | Never for ordering; timestamps are only for display |
| Persistence | IndexedDB | Memory only | Shared or sensitive computers |
| Tabs | Leader tab | Socket per tab | Very few users open several tabs |
| Receipts | Watermark per chat | Per message | Exact per-message audit is needed |

## Follow-up questions

### How do you show who has read a group message?

Keep each member's `readUpTo`. A message is read by everyone whose watermark is at least its sequence. Compute it on demand instead of storing a list on each message.

### How do you count unread messages across devices?

The read watermark is stored on the server and pushed to all devices. Unread is the difference between the last sequence from others and the watermark.

### What if the outbox holds fifty messages after a long offline period?

Send them in order per conversation, waiting for each ack or using a small window, so order is preserved and the server is not flooded.

### How would you add message editing and deleting?

Send them as events that reference the message id and carry their own sequence, so late-joining devices apply them in order. Deletion leaves a tombstone.

## 60-second recap

A **WebSocket** managed by one connection layer with heartbeats and jittered backoff. A **sync engine** between the UI and the network writes to **IndexedDB** and an **outbox**. Messages carry a **client id** for deduplication and a **server sequence** for order, with gap fetching on reconnect. Statuses only move forward, one tab leads, the list is reverse virtualized, and content is treated as untrusted.
