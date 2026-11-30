## What the interviewer is testing

Design the web client of an interactive map like Google Maps: pan, zoom, search and markers. It tests **tiles, coordinate math, rendering pipelines, caching, gesture performance and handling many points**.

## The whole flow at a glance

```flow
== Open the map
user | Opens the map
app | Sets the camera: centre and zoom
app | Works out which tiles cover the screen
server | Tile CDN sends those tiles
app | Worker decodes them
screen | Draws the map
== Pan and zoom
user | Drags or pinches
screen | Redraws every frame | Uses cached or parent tiles meanwhile
app | Cancels tiles no longer needed
server | Sends the new tiles | ! Fails: keep blurry parent, retry
screen | Sharp detail appears
== Search
user | Searches "cafe"
app | Sends the text and visible area
server | Returns places, grouped if many
screen | Shows markers and a results list
user | Picks one and asks for a route
server | Returns the route line
screen | Draws it on the map
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Features? | Pan, zoom, place search, markers, route display |
| Do we build the renderer? | Explain how, a library is acceptable |
| Raster or vector tiles? | Compare and choose |
| How many markers? | Up to hundreds of thousands |
| Offline? | Recently viewed areas |

## Requirements

### Functional

- Pan and zoom smoothly.
- Search places and show results.
- Show markers with popups and clusters.
- Draw a route between two points.
- The view is shareable by URL.

### Non-functional

- Gestures feel immediate.
- Loads only what is visible.
- Bounded memory.
- The information is available without using the map.

### Out of scope

Route calculation, map data production, turn-by-turn navigation.

## High-level design (HLD)

```mermaid
flowchart TB
  Input["Pointer, wheel, keyboard"] --> Camera["Camera<br/>centre, zoom, bearing"]
  Camera --> Viewport["Visible tile calculator"]
  Viewport --> Manager["Tile manager<br/>queue, cache, cancel"]
  Manager --> CDN["Tile CDN"]
  Manager --> Worker["Workers decode vector tiles"]
  Worker --> Renderer["WebGL or canvas renderer"]
  Camera --> Renderer
  Search["Search box"] --> API["Places and routes API"]
  API --> Overlay["Markers, clusters, route"]
  Overlay --> Renderer
  Search --> Panel["Results list"]
```

| Part | Responsibility |
| --- | --- |
| Camera | The whole view as a few numbers |
| Tile calculator | Which tiles cover the screen |
| Tile manager | Fetches, caches and cancels |
| Workers | Decode and prepare geometry off the main thread |
| Renderer | Draws a frame from tiles plus camera |
| Overlay | Application data on top of the base map |

The framework around the map should **not** re-render on every frame. The map is an imperative object held in a ref, with events flowing out.

## Low-level design (LLD)

### The tile pyramid

At zoom `z` the world is a square of `2^z` by `2^z` tiles. Each step in zoom splits a tile into four.

```mermaid
flowchart TB
  Z0["Zoom 0: 1 tile"] --> Z1["Zoom 1: 4 tiles"]
  Z1 --> Z2["Zoom 2: 16 tiles"]
  Z2 --> Zn["Zoom z: 4 to the power z tiles"]
```

```ts
// Web Mercator
function tileFor(lat: number, lng: number, z: number) {
  const n = 2 ** z
  const rad = (lat * Math.PI) / 180
  const x = Math.floor(((lng + 180) / 360) * n)
  const y = Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n)
  return { x, y, z }
}

function visibleTiles(centre: { x: number; y: number }, width: number, height: number, z: number, size = 256) {
  const tiles = []
  const x0 = Math.floor(centre.x - width / 2 / size), x1 = Math.floor(centre.x + width / 2 / size)
  const y0 = Math.floor(centre.y - height / 2 / size), y1 = Math.floor(centre.y + height / 2 / size)
  const n = 2 ** z
  for (let x = x0; x <= x1; x++)
    for (let y = Math.max(0, y0); y <= Math.min(n - 1, y1); y++)
      tiles.push({ x: ((x % n) + n) % n, y, z })   // wrap east and west
  return tiles
}
```

Here `centre` is expressed in tile units.

### Tile life cycle

```mermaid
stateDiagram-v2
  [*] --> Needed
  Needed --> Loading : slot free, nearest first
  Needed --> Dropped : left the view
  Loading --> Dropped : cancelled
  Loading --> Decoding
  Decoding --> Ready
  Loading --> Failed
  Failed --> Needed : retry later
  Ready --> Cached : off screen
  Cached --> Ready : visible again
  Cached --> Dropped : evicted
```

While a tile loads, draw its **parent tile scaled up** or its children scaled down, so there are no blank holes.

```mermaid
classDiagram
  class MapController {
    +setCamera(camera)
    +on(event, handler)
    +destroy()
  }
  class TileManager {
    +update(visible)
    -cache LRU
    -inFlight Map
  }
  class Renderer {
    +draw(tiles, camera, layers)
  }
  class Layer {
    +hitTest(point)
  }
  MapController --> TileManager
  MapController --> Renderer
  Renderer --> Layer
```

## Data model

```ts
interface Camera { lat: number; lng: number; zoom: number; bearing: number }
interface Place { id: string; name: string; lat: number; lng: number; category: string }
interface Route { points: string; distanceMeters: number; durationSeconds: number }  // encoded polyline
```

## API design

```text
GET /tiles/{style}/{z}/{x}/{y}?v=2025          long cache, immutable per version
GET /places/search?q=cafe&bbox=...&limit=20
GET /places/clusters?bbox=...&zoom=11
GET /routes?from=26.9,75.8&to=28.4,77.0
```

Round the bounding box to tile boundaries so nearby requests share cache entries.

## Key flow: the user pans

```mermaid
sequenceDiagram
  actor U as User
  participant C as Camera
  participant T as Tile manager
  participant W as Worker
  participant R as Renderer
  U->>C: drag
  loop every frame
    C->>R: new camera
    R-->>U: draw cached and parent tiles
  end
  C->>T: visible set changed
  T->>T: cancel tiles no longer needed
  T->>W: fetch and decode missing tiles
  W-->>T: geometry
  T->>R: redraw with detail
  U->>C: release
  C->>C: momentum, then update URL and search area
```

## Deep dives

### Raster or vector tiles

| | Raster (images) | Vector (geometry) |
| --- | --- | --- |
| Client work | Very low | Parsing and GPU drawing |
| Zoom | Blurry between levels | Sharp and continuous |
| Styling | Fixed on server | Changeable on client, dark mode |
| Rotation and labels | Labels rotate with image | Labels stay upright |
| Weak devices | Better | Heavier |

Choose vector tiles with WebGL, with raster as a fallback.

### Many markers

Do not create 100,000 DOM elements. **Cluster** by zoom level, on the server or with a spatial index in a worker, and draw points in WebGL or canvas. Use a spatial index for hit testing. DOM markers are fine for a few dozen rich ones.

### Gestures

Zoom around the pointer, so the place under it stays still. Support pinch with two pointers. Apply input once per frame and add momentum. Set `touch-action` on the map and consider requiring two fingers when the map is embedded in a scrolling page.

### Caching

An in-memory least recently used cache for decoded tiles, HTTP caching for downloads and a bounded Service Worker cache for offline areas, respecting the provider's terms.

### Search

Debounce, cancel stale requests, bias results to the visible area and offer "search this area" instead of refreshing on every pan.

## Performance, accessibility and security

- Load the map library lazily; show a static preview first.
- Provide a **results list** with the same information, keyboard panning and zooming, labelled controls and reduced motion for fly-to animations.
- Ask for location only after a user action and explain why.
- Restrict public API keys by origin and quota; escape place names in popups.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Tiles | Vector | Raster | Low-end devices or a fixed style |
| Engine | Existing library | Own renderer | Maps are the core product with special needs |
| Clustering | Server for huge sets | Client | A few thousand points |
| Markers | GPU layer | DOM | Few markers with rich content |
| State | Imperative map, events out | Framework-controlled camera | Rarely moving maps |

## Follow-up questions

### Why does the map jank when markers update?

Often because all markers are rebuilt on each change or React renders on camera movement. Diff by id, batch updates and move drawing to a GPU layer.

### How do you draw a very long route?

Simplify it according to zoom and draw only the visible part.

### Why do areas near the poles look huge?

Web Mercator stretches distances with latitude. Compute real distances with spherical formulas, not screen pixels.

## 60-second recap

The view is a **camera**; the world is a **tile pyramid**. A tile manager loads visible tiles nearest first, cancels others, shows parents meanwhile and caches with LRU. **Workers** decode vector tiles for a **WebGL renderer**, points are **clustered**, gestures run per frame outside the framework, and a list offers an accessible alternative.
