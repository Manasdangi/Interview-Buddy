## What the interviewer is testing

Design the web app of a photo sharing product like Instagram: a feed, stories and creating a post. It combines **media performance, the upload pipeline, optimistic social actions and mobile web behaviour**.

## The whole flow at a glance

```flow
== Home feed
user | Opens the app
screen | Shows saved shell and placeholders
server | Returns stories and posts
screen | Loads photos as you scroll | Only one video plays at a time
== Watch a story
user | Taps a story
app | Starts the timer when media is ready | Next story is preloaded
screen | Moves on automatically | Press and hold pauses
== Post a photo
user | Picks a photo, crops, writes a caption
app | Resizes the photo in a worker | Smaller upload, screen stays smooth
screen | Shows the post as "uploading"
app | Saves a draft, then uploads | ! Fails: keep draft and retry
server | Processes the image, creates the post
screen | Real post replaces the pending one
== Like
user | Double taps
screen | Heart fills at once
server | Saves the like | ! Fails: undo the heart
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Which features? | Feed, stories, post creation, likes and comments |
| Media? | Photos and short videos |
| Editing? | Crop and a few filters |
| Offline? | View cached feed, retry posting |
| Platforms? | Mobile web first, installable |

## Requirements

### Functional

- Scroll a feed of posts, including carousels and video.
- Watch stories that advance automatically.
- Create a post: select, crop, filter, caption, share.
- Like and comment.

### Non-functional

- Fast first photo on slow networks.
- Smooth scrolling with low memory.
- Posting survives a poor connection.
- Accessible, with alternative text.

### Out of scope

Ranking, direct messages, advertising.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Client["Web app (installable)"]
    Shell["App shell and router"]
    Feed["Feed"]
    Stories["Story viewer"]
    Composer["Post composer"]
    Cache[("Entity store")]
    Media["Media manager<br/>preload, autoplay, release"]
    UploadQ[("Upload queue in IndexedDB")]
    SW["Service Worker"]
  end
  API["API"]
  Store["Object storage"]
  Proc["Image and video processing"]
  CDN["Media CDN"]
  Shell --> Feed
  Shell --> Stories
  Shell --> Composer
  Feed --> Cache
  Stories --> Cache
  Feed --> Media
  Stories --> Media
  Media --> CDN
  Composer --> UploadQ --> Store
  Store --> Proc --> CDN
  Cache <--> API
  SW -.->|caches shell and media| Shell
```

**Rendering:** server-render public profiles and post pages for sharing previews; the signed-in app can be client rendered on a cached shell.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Home["HomeScreen"] --> Tray["StoryTray"]
  Home --> List["VirtualFeed"]
  List --> Post["PostCard"]
  Post --> Author["AuthorHeader"]
  Post --> Carousel["MediaCarousel"]
  Post --> Bar["ActionBar"]
  Post --> Caption["Caption"]
  Carousel --> Photo["Photo"]
  Carousel --> Video["FeedVideo"]
  Tray --> Viewer["StoryViewer (route)"]
  Viewer --> Progress["ProgressSegments"]
  Viewer --> Stage["StoryStage"]
```

### Story viewer state

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Playing : media ready
  Playing --> Held : press and hold or tab hidden
  Held --> Playing : release
  Playing --> Loading : timer ends or tap next
  Playing --> Loading : tap previous
  Playing --> Closed : last story or swipe down
  Loading --> Closed : close
  Closed --> [*]
```

The timer starts **when the media is ready**, not when it is requested. For video, progress follows the video's own time. Preload the next one or two items.

```ts
function useStoryProgress(durationMs: number, playing: boolean, onDone: () => void) {
  const bar = useRef<HTMLDivElement>(null)
  const elapsed = useRef(0)
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      elapsed.current += now - last
      last = now
      const ratio = Math.min(1, elapsed.current / durationMs)
      if (bar.current) bar.current.style.transform = `scaleX(${ratio})`
      if (ratio === 1) onDone()
      else frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [durationMs, playing, onDone])
  return bar
}
```

The bar is updated through a ref, so no React render happens per frame. Reset `elapsed` by keying the component on the story id.

## Data model

```mermaid
erDiagram
  USER ||--o{ POST : creates
  POST ||--|{ MEDIA : contains
  POST ||--o{ COMMENT : has
  POST ||--o{ LIKE : receives
  USER ||--o{ STORY : publishes
```

```ts
interface Media { id: string; type: 'image' | 'video'; width: number; height: number; src: string; placeholder: string; alt: string }
interface Post { id: string; authorId: string; media: Media[]; caption: string; likeCount: number; likedByMe: boolean }
interface Draft { localId: string; files: Blob[]; edits: Edit[]; caption: string; status: 'editing' | 'uploading' | 'publishing' | 'failed' }
```

## API design

```text
GET    /feed?cursor=
GET    /stories                       tray with seen markers
POST   /stories/{id}/seen             batched
POST   /media                         -> signed upload URL and media id
POST   /posts      { mediaIds, caption }     Idempotency-Key header
PUT    /posts/{id}/like
DELETE /posts/{id}/like
```

`PUT` and `DELETE` for likes are **idempotent**, so retrying is safe and a "toggle" endpoint is avoided.

## Key flow: publishing a post

```mermaid
sequenceDiagram
  actor U as User
  participant C as Composer
  participant W as Canvas worker
  participant Q as Upload queue
  participant A as API
  participant S as Storage
  U->>C: choose photo, crop, caption
  C->>W: apply crop and filter, resize, encode
  W-->>C: processed file
  U->>C: share
  C->>Q: save draft
  C-->>U: show pending post in feed
  Q->>A: request upload URL
  Q->>S: upload
  Q->>A: create post with idempotency key
  A-->>Q: post
  Q-->>C: replace pending post
```

## Deep dives

### Image processing on the client

Downscale before uploading to save time and data. Use `createImageBitmap` and `OffscreenCanvas` in a worker where available. Respect the orientation stored in the photo. Re-encoding through a canvas drops metadata such as location, but the **server must still strip it**.

### Feed video

Only the most visible video plays, muted, with `playsinline`. Observe visibility, pause others, and remove the source from distant players to free decoders and memory. Respect data saver.

### Likes

Update instantly. Keep the latest intended value, send one request at a time per post, and if the user changed their mind meanwhile send the new value afterwards. Roll back with a message on permanent failure.

### Offline and install

The Service Worker caches the shell and recently viewed images with a size limit. Drafts live in IndexedDB. Background sync is not available everywhere, so also retry when the app opens or comes online.

### Memory

Virtualize the feed with heights known from media dimensions, keep the focused post mounted, and revoke object URLs created for previews.

## Performance, accessibility and security

- First photo high priority with `srcset`; placeholders reserve exact space.
- Split the composer and filters into a separate chunk.
- Encourage alt text and offer generated suggestions; stories need pause and next controls usable by keyboard and screen reader, and auto-advance should be stoppable.
- Enforce privacy on the server, use signed media URLs for private accounts, and render captions as text with safe links.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Processing | Resize on client, finalise on server | Server only | Very weak devices or original quality needed |
| Posting | Optimistic with queue | Blocking screen | Failure would be costly |
| Story timing | Animation frame with ref | CSS animation | No dynamic video durations |
| Filters | Canvas or WebGL | CSS filters | Preview only; CSS does not change the file |
| App type | Installable web app | Native app | Deep device features are required |

## Follow-up questions

### How do you mark stories as seen efficiently?

Queue ids, send them in batches, and flush on close or when the page hides.

### The same post appears in feed and profile. How do you keep counts equal?

Store posts by id and let both screens read the same entity.

### How would you add live filters on the camera?

Draw camera frames through WebGL, capture the canvas stream, and drop quality on slow devices.

## 60-second recap

A feed over a **normalised store**, virtualized with known media sizes; a **media manager** that preloads, autoplays one video and releases the rest; a **story state machine** with frame-based progress; and a composer that processes images in a **worker**, saves drafts, uploads to storage and publishes **idempotently** with an optimistic pending post.
