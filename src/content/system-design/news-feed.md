## What the interviewer is testing

Design the home feed of a social network: a long list of posts that loads as you scroll, lets you publish, react and comment, and shows new activity. It looks simple and touches almost everything: **pagination, caching, list performance, optimistic updates, media loading and real-time freshness**.

## The whole flow at a glance

```flow
== Open the feed
user | Opens the feed page
server | Sends the page with the first posts | Content is visible quickly
screen | Draws only posts near the viewport | This is called virtualization
== Scroll for more
user | Scrolls towards the end
app | Asks for the next page with a cursor | ! Request fails: show Retry
server | Returns the next posts and a new cursor
app | Stores posts by id and appends them
screen | New posts appear below | No jump, no duplicates
== Publish a post
user | Writes text, picks a photo
app | Uploads the photo straight away | Gets back a media id
user | Presses Post
screen | Post appears at once as "sending"
app | Sends it with an idempotency key | ! Fails: mark "retry", keep the draft
server | Saves it once and returns the real post
screen | Temporary post is replaced
== Someone else posts
server | Pushes a "new posts" event (SSE)
screen | Shows a "3 new posts" button | Reading position does not move
user | Taps the button to see them
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Which post types? | Text, images and video |
| Which actions? | Create, react, comment, share |
| Is the order chronological or ranked? | Ranked by the server; the client keeps that order |
| Web, mobile web or native? | Web, desktop and mobile |
| Must it be indexable? | No, the feed is behind a login |
| How fresh must it be? | New posts announced within seconds |

## Requirements

### Functional

- See a feed of posts and load more while scrolling.
- Publish a post with text and media.
- React to a post and open its comments.
- Be told about newer posts without losing your place.

### Non-functional

- The first posts appear quickly (good LCP) and scrolling stays smooth after hundreds of posts.
- Actions feel instant, even on a slow network.
- Keyboard and screen-reader users can read and act on the feed.
- Failures are recoverable and never lose a draft.

### Out of scope

The ranking algorithm, ads auction, direct messages and the notification centre.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Client["Browser"]
    Composer["Post composer"]
    List["Feed list (virtualized)"]
    Banner["New posts banner"]
    Controller["Feed controller<br/>paging, actions, retries"]
    Store[("Client store<br/>posts by id, ordered ids, users")]
    Queue[("Outbox<br/>pending writes")]
    Live["Live updates client (SSE)"]
    Data["Data access layer<br/>HTTP, dedupe, cache"]
  end
  subgraph Server["Backend"]
    API["Feed API"]
    Media["Media upload and CDN"]
    Push["Event stream"]
  end
  Composer -->|publish| Controller
  List -->|scroll, like| Controller
  Banner -->|show new| Controller
  Controller -->|update| Store
  Controller -->|writes| Queue
  Controller -->|reads| Data
  Queue --> Data
  Data --> API
  Data --> Media
  Push --> Live
  Live -->|new post ids| Store
```

| Part | Responsibility |
| --- | --- |
| Feed list | Renders only the posts near the viewport and asks for more near the end |
| Composer | Holds the draft, uploads media, submits |
| Feed controller | The only place that knows the rules: paging, optimistic changes, rollback |
| Client store | One copy of every post and author, so an edit updates everywhere |
| Outbox | Keeps writes that have not been confirmed, and retries them |
| Data access layer | Adds auth, merges identical requests, maps API shapes to store shapes |
| Live updates client | Receives "new posts" and counter changes |

The view layer reads from the client store and sends user actions to the feed controller. The arrows above follow those actions and the data they change.

**Rendering choice:** server-render the app shell and the first few posts for a fast first view, then continue on the client. A pure client-side app is acceptable if you inline the first page request early and show a skeleton.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Page["FeedPage"] --> Composer["Composer"]
  Page --> Banner["NewPostsBanner"]
  Page --> Virtual["VirtualFeed"]
  Composer --> Editor["TextEditor"]
  Composer --> Picker["MediaPicker"]
  Virtual --> Card["PostCard"]
  Virtual --> Sentinel["LoadMoreSentinel"]
  Card --> Header["AuthorHeader"]
  Card --> Body["PostBody"]
  Card --> Media["MediaGrid or VideoPlayer"]
  Card --> Actions["ActionBar"]
  Card --> Comments["CommentPreview (lazy)"]
```

`PostCard` receives a post **id**, not a post object. It subscribes to just that entry, so a like re-renders one card and not the whole list.

### Core interfaces

```ts
interface FeedController {
  loadFirstPage(): Promise<void>
  loadMore(): Promise<void>          // ignored while a request is already running
  react(postId: string, reaction: Reaction | null): Promise<void>
  publish(draft: Draft): Promise<void>
  showPendingPosts(): void           // moves buffered ids to the top
}

type FeedStatus = 'idle' | 'loading' | 'loadingMore' | 'error' | 'end'
```

### Infinite scroll states

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Ready : page received
  Loading --> Failed : request error
  Ready --> LoadingMore : sentinel visible and cursor exists
  LoadingMore --> Ready : append page
  LoadingMore --> Failed : request error
  Failed --> LoadingMore : retry
  Ready --> End : no next cursor
```

Modelling this as states prevents the classic bugs: duplicate page requests, a spinner that never stops, and retry loops.

### Optimistic reaction with rollback

```ts
const latest = new Map<string, number>()

async function react(postId: string, reaction: Reaction | null) {
  const version = (latest.get(postId) ?? 0) + 1
  latest.set(postId, version)

  const before = store.getPost(postId).viewerReaction
  store.applyReaction(postId, reaction)               // paint immediately

  try {
    await api.setReaction(postId, reaction)           // PUT: safe to repeat
  } catch {
    if (latest.get(postId) === version) {             // a newer tap wins
      store.applyReaction(postId, before)
      toast('Could not save your reaction')
    }
  }
}
```

Send the **desired final value** ("my reaction is love") instead of "toggle". Repeating a request then does no harm.

## Data model

```mermaid
erDiagram
  USER ||--o{ POST : writes
  POST ||--o{ MEDIA : contains
  POST ||--o{ COMMENT : has
  USER ||--o{ COMMENT : writes
```

```ts
interface Post {
  id: string
  authorId: string
  text: string
  media: Array<{ id: string; type: 'image' | 'video'; url: string; width: number; height: number }>
  counts: { reactions: number; comments: number; shares: number }
  viewerReaction: Reaction | null
  createdAt: string
}

interface FeedState {
  postsById: Record<string, Post>
  usersById: Record<string, User>
  feedIds: string[]            // order comes from the server
  pendingIds: string[]         // new posts not yet shown
  nextCursor: string | null
  status: FeedStatus
}
```

Storing posts **normalized** (by id, separate from the order) means one update reaches every place that shows the post. Media carries `width` and `height` so space is reserved before it loads.

## API design

| Method and path | Purpose | Notes |
| --- | --- | --- |
| `GET /feed?cursor=&limit=10` | One page of posts | Returns `items`, `nextCursor` |
| `POST /posts` | Publish | Takes an `Idempotency-Key` header |
| `PUT /posts/{id}/reaction` | Set my reaction | Idempotent |
| `DELETE /posts/{id}/reaction` | Remove it | Idempotent |
| `GET /posts/{id}/comments?cursor=` | Comments, on demand | Not part of the feed payload |
| `POST /media/uploads` | Get a direct upload URL | File goes straight to storage |
| `GET /feed/events` | SSE stream | `new_posts`, `counts_changed` |

**Why a cursor?** With page numbers, three new posts arriving while you read push old ones onto the next page and you see them twice. A cursor says "continue after this item" and stays stable.

## Key flow: publishing a post

```mermaid
sequenceDiagram
  actor User
  participant C as Composer
  participant F as Feed controller
  participant S as Store
  participant M as Media storage
  participant A as Feed API
  User->>C: Write text, pick a photo
  C->>M: Upload photo to a signed URL
  M-->>C: mediaId
  User->>C: Press Post
  C->>F: publish(draft)
  F->>S: Insert temporary post marked "sending"
  F->>A: POST /posts with idempotency key
  alt success
    A-->>F: Saved post with real id
    F->>S: Replace temporary post
  else failure
    A-->>F: Error or timeout
    F->>S: Mark "failed, retry"
  end
```

The upload starts as soon as the file is chosen, so pressing Post feels fast. The idempotency key means a retry after a timeout cannot create the post twice.

## Deep dives

### Keeping a long feed fast

Hundreds of cards mean thousands of DOM nodes, growing memory and slow style recalculation. **Virtualization** renders only the visible cards plus a small buffer and uses spacers (or absolute positions) for the rest.

Feed posts have unknown heights, so:

1. Start with an estimated height per post type.
2. Measure each card after render with `ResizeObserver` and cache the height by id.
3. When something above the viewport changes size, adjust the scroll offset by the difference so the reader does not jump.

Alternatives: CSS `content-visibility: auto` skips rendering work for off-screen cards while keeping them in the DOM, which keeps find-in-page working but does not cap DOM size. Say which you choose and why.

Trigger the next page with an `IntersectionObserver` on a sentinel placed a screen or two before the end, rather than a scroll listener.

### Fresh posts without losing your place

Inserting new posts at the top while someone reads moves the content under their eyes. Instead, put new ids in `pendingIds` and show a "3 new posts" button. Pressing it moves them into `feedIds` and scrolls up. Counter changes (likes) can update in place because they do not move anything.

SSE fits because traffic is one way and the browser reconnects by itself, resending the last event id. Over HTTP/1.1 a browser allows only about six connections per origin, so serve it over HTTP/2 or share one connection across tabs. Close the stream in hidden tabs and refetch on return.

### Media

- Serve resized variants with `srcset` and `sizes`, in modern formats, from a CDN.
- Load the first image eagerly with `fetchpriority="high"`; use `loading="lazy"` below it.
- Show a tiny blurred placeholder inside the reserved box.
- Video: show a poster, attach the source near the viewport, autoplay muted only while mostly visible, pause when it leaves, and respect data-saver and reduced-motion settings.

### Caching and restoring position

Cache the feed in memory so going to a profile and back is instant: show cached posts, then revalidate in the background. Save the scroll position and measured heights. Persisting the first page to `IndexedDB` allows something to show offline, clearly marked as old. Clear all of it on logout.

## Performance, accessibility and security

- **Loading:** split the composer, video player and comment thread into separate chunks. Prefetch comments on hover or focus.
- **Input delay:** keep re-renders local to a card; batch live counter updates.
- **Accessibility:** use `role="feed"` with each post an `article` carrying `aria-posinset` and `aria-setsize`; offer a keyboard way to move between posts; announce "new posts available" politely; require alt text support in the composer.
- **Security:** render text as text, never as HTML. Build links from parsed URLs with allowed schemes only. Cookie sessions need CSRF protection.
- **Errors:** a failed page shows an inline retry at the bottom and keeps loaded posts.
- **Measure:** LCP, INP, CLS, time to first post, and error rate per action.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Pagination | Cursor | Offset | Users need numbered pages |
| Freshness | SSE | Polling | Updates are rare or infrastructure cannot stream |
| Freshness | SSE | WebSocket | The client also sends frequent real-time data |
| Long list | Virtualization | `content-visibility` | Lists are moderate and find-in-page matters |
| First view | SSR then client | CSR only | Server cost or simplicity matters more than first paint |
| Store | Normalized | Cache per request | The same item rarely appears in two places |

## Follow-up questions

### How do you avoid duplicate posts between pages?

Keep the cursor from the last response and filter new ids against the ones already in the list. Ranked feeds may re-rank between requests, so the server can also carry a snapshot id in the cursor.

### What happens if a user taps like five times quickly?

The UI follows every tap. Send only the final state, debounced slightly, and ignore failures of superseded requests, as the version check above does.

### How would you support a feed that is open for hours?

Cap the number of posts kept in memory and drop the oldest ones from the far end, release video elements and object URLs, and refresh from the top after long inactivity.

### How do you show comments without slowing the feed?

Ship only a count and perhaps two preview comments. Load the thread and its code when opened.

## 60-second recap

Server-render the first posts, then use **cursor pagination** triggered by an intersection observer. Keep posts **normalized** in a store, render a **virtualized** list that subscribes per id, and make writes **optimistic** with idempotent requests and rollback. Announce new posts over **SSE** without moving the reader. Reserve media space, lazy load, and design the feed role, keyboard movement, retry and offline states.
