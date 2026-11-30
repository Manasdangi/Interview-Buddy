## What the interviewer is testing

Design the web client of a video product like YouTube or Netflix: browsing, the watch page and above all the **player**. The interviewer wants to hear about **adaptive bitrate streaming, buffering, player state, performance of the first frame and measuring playback quality**.

## The whole flow at a glance

```flow
== Start playing
user | Opens a video
screen | Shows poster and title at once
app | Asks for video details
server | Returns manifest link and resume time
app | Reads the manifest | Lists every quality, cut into segments
server | CDN sends the first small segments | Low quality first, to start fast
screen | First frame plays
== While watching
app | Measures network speed and buffer
app | Picks quality for the next segment | Slow net: lower. Good net: higher
server | CDN sends that segment | ! Fails: retry, then lower quality
screen | Video keeps playing smoothly | Buffer empty: show a spinner
== Seek and leave
user | Drags the seek bar
screen | Shows a thumbnail preview
app | Fetches segments from the new time
app | Saves progress regularly | Also when the page is hidden
server | Remembers where you stopped
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| On demand or live? | On demand, with a note on live |
| Do we encode video? | The backend does; the client receives streaming manifests |
| Content protection? | Some titles need DRM |
| Devices? | Desktop and mobile web |
| Key features? | Quality selection, subtitles, resume, previews on seek |

## Requirements

### Functional

- Browse rows of videos and open a watch page.
- Play, pause, seek, change volume, speed, quality and subtitles.
- Resume from the last position on any device.
- Show a thumbnail preview while scrubbing.

### Non-functional

- Playback starts quickly.
- Rebuffering is rare, and quality adapts to the network.
- Controls work with keyboard and screen reader.
- Playback problems are measurable in production.

### Out of scope

Upload, transcoding, recommendations, payments.

## High-level design (HLD)

```mermaid
flowchart TB
  subgraph Browser
    Pages["Browse and watch pages (SSR)"]
    Controls["Player controls"]
    Core["Player core<br/>state machine"]
    ABR["Adaptive bitrate controller"]
    Loader["Segment loader"]
    MSE["Media Source buffer"]
    Video["video element"]
    QoE["Playback analytics"]
  end
  API["Video API"]
  CDN["CDN: manifests, segments, subtitles"]
  DRM["Licence server"]
  Pages --> API
  Controls <--> Core
  Core --> ABR --> Loader
  Loader --> CDN
  Loader --> MSE --> Video
  Core <--> Video
  Core --> DRM
  Core --> QoE
```

| Part | Responsibility |
| --- | --- |
| Player core | One source of truth for playback state and commands |
| Adaptive bitrate controller | Picks which quality to fetch next |
| Segment loader | Downloads small pieces of video and audio, with retry |
| Media Source buffer | Feeds those pieces to the video element |
| Controls | Pure UI that sends commands and reads state |
| Playback analytics | Startup time, rebuffering, errors, quality |

### How adaptive streaming works

The video is encoded at several qualities and cut into segments of a few seconds. A **manifest** lists them. The two common formats are **HLS** and **DASH**. The client chooses a quality for each segment, so it can change during playback.

```mermaid
flowchart LR
  Source["Original video"] --> Enc["Encoder"]
  Enc --> L["360p segments"]
  Enc --> M["720p segments"]
  Enc --> H["1080p segments"]
  L --> Man["Manifest"]
  M --> Man
  H --> Man
  Man --> Player["Player picks per segment"]
```

Browsers that support HLS natively can play the manifest URL directly. Elsewhere a library such as hls.js or dash.js uses **Media Source Extensions**. Use a library; explaining its jobs is what matters.

**Rendering:** server-render the watch page's title, poster and description for search and sharing. Load the player code only on pages that play video.

## Low-level design (LLD)

### Component tree

```mermaid
flowchart TB
  Watch["WatchPage"] --> Player["VideoPlayer"]
  Watch --> Meta["TitleAndDescription"]
  Watch --> Next["UpNextList"]
  Player --> Surface["video element"]
  Player --> Captions["CaptionLayer"]
  Player --> Overlay["Spinner and error overlay"]
  Player --> Bar["ControlBar"]
  Bar --> Play["PlayButton"]
  Bar --> Seek["SeekBar with preview"]
  Bar --> Volume["VolumeControl"]
  Bar --> Menu["Quality, speed and subtitle menu"]
```

### Player state machine

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Loading : load source
  Loading --> Ready : manifest and first segment
  Ready --> Playing : play
  Playing --> Paused : pause
  Paused --> Playing : play
  Playing --> Buffering : buffer empty
  Buffering --> Playing : enough data
  Playing --> Seeking : user seeks
  Seeking --> Buffering : target not buffered
  Seeking --> Playing : target buffered
  Playing --> Ended
  Loading --> Error : fatal
  Buffering --> Error : fatal
  Error --> Loading : retry
```

Without this, components invent flags like `isLoading && !isPlaying` that disagree.

### Adaptive bitrate logic

```ts
function chooseQuality(levels: Level[], throughput: number, bufferSeconds: number, current: number) {
  // Stay safe when the buffer is nearly empty
  if (bufferSeconds < 5) return 0
  const budget = throughput * 0.8
  let best = 0
  levels.forEach((level, index) => { if (level.bitrate <= budget) best = index })
  // Step up one level at a time, and only with a comfortable buffer
  if (best > current) return bufferSeconds > 15 ? current + 1 : current
  return best
}
```

Throughput is a smoothed average of recent downloads. Dropping quickly and rising slowly avoids the picture flickering between qualities. Never request a level larger than the player is displayed at.

### Subscribing to time without re-rendering everything

```ts
function useVideoValue<T>(video: HTMLVideoElement, events: string[], read: (v: HTMLVideoElement) => T) {
  return useSyncExternalStore(
    (onChange) => {
      events.forEach((name) => video.addEventListener(name, onChange))
      return () => events.forEach((name) => video.removeEventListener(name, onChange))
    },
    () => read(video),
  )
}
```

Only the seek bar and time label follow `timeupdate`. The rest of the page stays still.

## Data model

```ts
interface VideoDetails {
  id: string
  title: string
  durationSeconds: number
  posterUrl: string
  manifestUrl: string
  drm?: { licenseUrl: string }
  subtitles: { language: string; label: string; url: string }[]
  storyboard: { url: string; columns: number; rows: number; secondsPerTile: number }
  resumeAt: number
}

interface PlayerState {
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'seeking' | 'ended' | 'error'
  currentTime: number
  bufferedUntil: number
  qualityMode: 'auto' | number
  volume: number
  muted: boolean
  rate: number
}
```

## API design

```text
GET  /videos/{id}                  -> details and a short-lived manifest URL
PUT  /videos/{id}/progress         { "seconds": 754 }
POST /playback-events              [ { "type": "rebuffer", "ms": 800, "level": 2 } ]
GET  <manifest and segments from the CDN>
```

Save progress every few seconds of playback, on pause, and when the page is hidden using `sendBeacon` or `fetch` with `keepalive`.

## Key flow: pressing play

```mermaid
sequenceDiagram
  actor U as Viewer
  participant P as Player core
  participant A as API
  participant C as CDN
  participant B as Media buffer
  U->>P: open video
  P->>A: details
  A-->>P: manifest URL and resume point
  P->>C: manifest
  P->>C: init segment and first segment at low quality
  C-->>P: bytes
  P->>B: append
  B-->>U: first frame
  loop while buffer below target
    P->>P: measure throughput and pick quality
    P->>C: next segment
    P->>B: append
  end
```

## Deep dives

### Fast startup

- Show the poster at once; it is usually the LCP element.
- Preconnect to the CDN and request the manifest early.
- Start at a modest quality and climb.
- Keep the first segments short.
- Preload the player chunk when the user hovers a card.

Autoplay is only reliably allowed when muted, so handle a rejected `play()` promise by showing a play button.

### Buffer management

Fetch ahead to a target such as 30 seconds. Browsers limit buffer memory, so remove data well behind the playhead. On seek, cancel requests in flight and start at the segment containing the new time.

### Seek previews

Instead of decoding video, download a **sprite sheet** of small thumbnails. Compute the tile from the hovered time and move the background position. It is instant and cheap.

### Errors

Retry a failed segment with backoff, then try another CDN or a lower quality. Media decode errors may be recoverable by resetting the buffer. Show a clear message with a retry only when recovery fails, and keep the position.

### Live streams

The manifest keeps changing and is refetched. Latency depends on segment length and how far behind the live edge the player stays; low-latency variants send partial segments. The seek bar covers a sliding window.

## Performance, accessibility and security

**Metrics to track:** time to first frame, rebuffering ratio, rebuffer count, average bitrate, startup failures and errors by browser.

**Accessibility**

- Real buttons with labels, and a seek bar with `role="slider"`, value text such as "12 minutes of 40", and arrow key support.
- Keyboard shortcuts that do not fire while typing in a field.
- Captions that can be styled; never hide controls while they hold focus.

**Security:** use short-lived signed URLs. DRM uses Encrypted Media Extensions with a licence server; it raises the cost of copying but does not make it impossible.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Delivery | Segmented adaptive streaming | One MP4 file | Very short clips |
| Player | Library plus own UI | Native controls | Branding and features do not matter |
| Segment length | A few seconds | Longer segments | Efficiency matters more than quick adaptation |
| ABR signal | Throughput and buffer | Buffer only | Throughput readings are very noisy |
| State | State machine | Boolean flags | Never for a real player |

## Follow-up questions

### How would you keep a mini player running while browsing?

Mount the video element above the router so navigation does not destroy it, and move or resize its container. Picture-in-Picture is the browser's own option.

### How do you play videos in a scrolling feed?

Use `IntersectionObserver` to play only the most visible one, muted, preload very little for the next, and release the source of players far away.

### Why is the video buffering although the network is fast?

Check whether the device cannot decode the chosen quality, the CDN is slow for that segment, or the buffer is being cleared. Playback events with level and timing make this visible.

## 60-second recap

Videos arrive as **segments described by a manifest** (HLS or DASH), played through **Media Source Extensions** or natively. A **state machine** drives the player, an **ABR controller** picks quality from throughput and buffer, and controls subscribe only to what they show. Start fast with a poster and a low first level, recover from errors, report **playback quality metrics**, and make every control accessible.
