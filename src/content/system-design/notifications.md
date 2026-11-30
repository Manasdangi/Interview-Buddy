## What the interviewer is testing

Design the notification experience of a web app: toasts, an inbox with an unread badge, real-time delivery and browser push. It tests **delivery channels, deduplication, multi-tab behaviour, Service Workers, permissions and a clean internal API**.

## The whole flow at a glance

```flow
== App is open
app | One tab keeps a live connection (SSE) | Other tabs listen to it
server | Something happens, sends a notification
app | Drops duplicates, checks preferences
screen | Shows a toast and raises the badge
user | Opens the notification list
server | Returns the history
user | Clicks one
screen | Opens that page and marks it read | Synced to other tabs and devices
== Connection drops
app | Reconnects with the last event id
server | Sends what was missed | ! Too old: reload the inbox list
== App is closed
user | Has allowed push notifications | Asked only after a useful moment
server | Sends the message to the push service
app | Service Worker wakes up
screen | Shows a system notification
user | Taps it and the app opens
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Which surfaces? | Toasts, in-app inbox and web push |
| How fast? | Within a few seconds while the app is open |
| Volume? | Tens per day per user, bursts possible |
| Preferences? | Per category and channel |
| Closed browser? | Web push where supported |

## Requirements

### Functional

- Show toasts for new events and action results.
- Inbox with history, unread count, mark as read and mark all.
- Push notifications that open the right page.
- User preferences and muting.

### Non-functional

- Nothing lost after disconnects; nothing shown twice.
- All tabs and devices agree on read state.
- Not disruptive.
- Accessible.

### Out of scope

Email and SMS, the server pipeline that creates notifications.

## High-level design (HLD)

```mermaid
flowchart TB
  Server["Notification service"] -->|SSE while open| Channel["Channel manager<br/>one leader tab"]
  Server -->|Web Push| PushSvc["Browser push service"]
  PushSvc --> SW["Service Worker"]
  Channel --> Router["Notification router<br/>dedupe, preferences, rate limit"]
  SW --> OS["System notification"]
  Router --> Store[("Inbox store")]
  Router --> Toasts["Toast manager"]
  Store --> Badge["Badge and inbox panel"]
  App["Feature code"] -->|local results| Toasts
  Router <--> Tabs["BroadcastChannel to other tabs"]
```

| Channel | Works when | Best for |
| --- | --- | --- |
| SSE or WebSocket | App is open | Instant in-app updates |
| Web Push | App may be closed, permission granted | Important events |
| HTTP fetch | Always | Source of truth and catch-up |

Real-time messages are **hints**. The inbox API is the truth, so anything missed is recovered by fetching.

**SSE** fits because traffic is mostly server to client and reconnection is built in.

## Low-level design (LLD)

```mermaid
classDiagram
  class ChannelManager {
    +start()
    +becomeLeader()
    -lastEventId string
  }
  class Router {
    +handle(notification)
    -seen Set
  }
  class InboxStore {
    +upsert(items)
    +markRead(ids)
    +unreadCount() number
  }
  class ToastManager {
    +show(toast) string
    +dismiss(id)
    +pause()
    -queue Toast[]
  }
  ChannelManager --> Router
  Router --> InboxStore
  Router --> ToastManager
```

### Toast API

```ts
const id = toast.show({ title: 'Report ready', kind: 'success', action: { label: 'Open', run: openReport } })

toast.promise(saveProfile(), {
  loading: 'Saving…',
  success: 'Saved',
  error: 'Could not save',
})
```

The manager lives **outside React** with a subscribe function, so API clients can raise toasts without hooks.

```ts
let toasts: Toast[] = []
const listeners = new Set<() => void>()

export function show(next: Toast) {
  toasts = [...toasts.filter((t) => t.id !== next.id), next]   // same id replaces
  listeners.forEach((l) => l())
  return next.id
}
export const useToasts = () =>
  useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => toasts)
```

### Toast life cycle

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Visible : slot free
  Visible --> Paused : hover, focus or tab hidden
  Paused --> Visible : resume with time left
  Visible --> Leaving : timeout or dismiss
  Leaving --> [*]
```

Show only a few at once. Errors and toasts with actions should stay until dismissed.

## Data model

```ts
interface Notification {
  id: string                 // used for deduplication everywhere
  category: 'message' | 'billing' | 'security'
  title: string
  body: string
  url: string                // same-origin path
  groupKey?: string          // "3 people commented"
  createdAt: string
  readAt: string | null
}

interface Preferences { [category: string]: { toast: boolean; push: boolean; inbox: boolean } }
```

## API design

```text
GET    /notifications?cursor=&limit=20
GET    /notifications/unread-count
POST   /notifications/read          { "ids": ["n1"] }  or  { "upTo": "n90" }
GET    /notifications/stream        SSE; sends Last-Event-ID on reconnect
POST   /push/subscriptions          { endpoint, keys }
DELETE /push/subscriptions/{id}
PUT    /preferences
```

Marking all as read uses a watermark, so notifications arriving at the same moment are not marked by accident.

## Key flow: opting in and receiving a push

```mermaid
sequenceDiagram
  actor U as User
  participant A as App
  participant SW as Service Worker
  participant P as Push service
  participant S as Server
  U->>A: turn on alerts
  A->>U: browser permission prompt
  U-->>A: allow
  A->>SW: register
  A->>P: subscribe with server public key
  P-->>A: subscription
  A->>S: save subscription
  S->>P: encrypted message
  P->>SW: push event
  SW->>SW: show notification
  U->>SW: click it
  SW->>A: focus an open tab or open the URL
```

```ts
self.addEventListener('push', (event) => {
  const data = event.data.json()
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, tag: data.id, data }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(openOrFocus(event.notification.data.url))
})
```

## Deep dives

### Asking permission

Never prompt on page load. Explain the benefit in your own UI after a relevant action, then call the browser prompt from that click. A denial is hard to reverse. Support differs by platform; on iOS, web push is available to web apps added to the home screen, so detect support rather than assume it.

### One connection, many tabs

A leader tab, chosen with the Web Locks API, holds the stream and shares events over `BroadcastChannel`. Only the visible tab shows the toast. This also avoids the per-origin connection limit of SSE over HTTP/1.1.

### Reconnect and catch-up

SSE resends `Last-Event-ID`. If the server cannot replay that far, the client fetches the first inbox page and the unread count. Merge by id.

### Bursts

Group by `groupKey`, cap toasts per interval and replace several with "12 new notifications". Update the badge once per frame.

### Subscription hygiene

Subscriptions expire or change. Re-check on startup, remove ones the push service reports as gone, and delete the subscription on logout so the next user of the device sees nothing private.

## Performance, accessibility and security

- A live region that exists from page load: polite for information, assertive only for urgent errors.
- Toasts must not steal focus; provide a keyboard shortcut to reach them and pause timers on focus.
- Everything in a toast must also be available in the inbox.
- Accept only same-origin URLs, render text rather than HTML, and keep sensitive details out of push bodies since they appear on lock screens.
- Measure delivery delay, opt-in rate, clicks and mutes.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Live transport | SSE | WebSocket | A socket already exists for chat |
| Connections | Leader tab | One per tab | Simplicity matters and HTTP/2 is available |
| Toast state | External store | React context | Toasts are only raised from components |
| Unread count | Server value plus local changes | Count loaded items | Never; loaded items are partial |
| Push content | Short summary | Full text | Content is not sensitive |

## Follow-up questions

### The badge says 5 but the list shows 3 unread. Why?

The count and list were read at different times, or the client counted only loaded pages. Take the count from the server and apply local changes until the next sync.

### How would polling compare?

Simple and robust, with delay and wasted requests. It is a good fallback, with longer intervals when the tab is hidden.

### How do you prevent showing a toast for your own action twice?

Give the local toast and the server event the same id or correlation key.

## 60-second recap

**SSE** for live delivery, **Web Push through a Service Worker** when closed, and the **inbox API** as truth. A router deduplicates by id and applies preferences; one **leader tab** connects and broadcasts. The **toast manager** lives outside React, queues and pauses. Ask permission in context, accept only safe URLs and use polite live regions.
