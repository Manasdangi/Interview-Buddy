## What the interviewer is testing

Design a reusable carousel (slider). The product is small, so the interviewer expects **depth**: a clean component API, correct **infinite looping**, touch gestures, smooth animation, image loading and accessibility.

## The whole flow at a glance

```flow
== First paint
user | Opens the page
screen | Shows the first slide | Space reserved, no jump
app | Loads this image and its neighbours | The rest load only when needed
== Next slide
user | Presses Next or swipes
app | Changes the current index | The one piece of main state
screen | Slides the track with CSS transform | ! Image not ready: placeholder
screen | Announces "Slide 2 of 5"
== Looping at the end
user | Presses Next on the last slide
screen | Animates to a copy of slide 1
app | On animation end, jumps to real slide 1 | No animation, so nobody notices
== Autoplay
app | Timer moves to the next slide
user | Hovers, focuses or hides the tab
app | Pauses the timer | A visible Pause button too
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Reusable library component or one page? | Reusable |
| Slides visible at once? | One by default, several on wide screens |
| Loop forever? | Optional |
| Autoplay? | Optional, with pause |
| Content? | Mostly images, but any content allowed |

## Requirements

### Functional

- Previous, next, dots and swipe.
- Optional loop and autoplay.
- Several slides per view with a gap.
- Controlled or uncontrolled current slide.

### Non-functional

- Animation stays at the display's frame rate.
- Only nearby images are downloaded.
- Usable by keyboard and screen reader.
- No layout shift; works with server rendering.

### Out of scope

Video playback controls, a zoom lightbox.

## High-level design (HLD)

```mermaid
flowchart TB
  Consumer["Page using the carousel"] --> Root["Carousel root<br/>index, options"]
  Root --> Engine["Position engine<br/>index to offset"]
  Root --> Gesture["Gesture handler<br/>pointer events"]
  Root --> Auto["Autoplay timer"]
  Engine --> Track["Track element<br/>CSS transform"]
  Gesture --> Engine
  Auto --> Root
  Track --> Slides["Slides"]
  Slides --> Loader["Lazy image loading"]
  Root --> Controls["Arrows, dots, pause"]
```

The state is tiny: **the current index**. Everything visible is derived from it, plus the drag offset while a finger is down.

### Two ways to move slides

| Approach | How | Notes |
| --- | --- | --- |
| Native scroll with CSS scroll snap | A horizontally scrolling container | Free momentum and touch, little code; looping and exact control are harder |
| Transform track | Move a flex row with `translate3d` | Full control and easy loops; you handle gestures |

Say you would **use scroll snap if no looping is needed**, then design the transform version.

## Low-level design (LLD)

### Component API

```tsx
<Carousel loop slidesPerView={1} gap={16} index={index} onIndexChange={setIndex}>
  <Carousel.Viewport>
    {images.map((image) => (
      <Carousel.Slide key={image.id}><img src={image.src} alt={image.alt} /></Carousel.Slide>
    ))}
  </Carousel.Viewport>
  <Carousel.Previous />
  <Carousel.Dots />
  <Carousel.Next />
</Carousel>
```

### Component structure

```mermaid
flowchart TB
  C["Carousel (context provider)"] --> V["Viewport (overflow hidden)"]
  C --> P["Previous"]
  C --> N["Next"]
  C --> D["Dots"]
  C --> T["PauseButton"]
  V --> Tr["Track (transform)"]
  Tr --> CloneEnd["Clone of last slide"]
  Tr --> S["Slides 1 to n"]
  Tr --> CloneStart["Clone of first slide"]
```

### Infinite loop with clones

Render `[last, 1, 2, 3, first]`. Animate into a clone, then, when the transition ends, jump **without animation** to the real slide that looks identical.

```ts
const slides = [items[items.length - 1], ...items, items[0]]
const [position, setPosition] = useState(1)       // 1 is the first real slide
const [animate, setAnimate] = useState(true)

function onTransitionEnd(event: React.TransitionEvent) {
  if (event.target !== event.currentTarget) return // ignore bubbled child transitions
  if (position === 0) { setAnimate(false); setPosition(items.length) }
  if (position === items.length + 1) { setAnimate(false); setPosition(1) }
}

const realIndex = (position - 1 + items.length) % items.length
const style = {
  transform: `translate3d(calc(${-position * 100}% + ${drag}px), 0, 0)`,
  transition: animate && drag === 0 ? 'transform 300ms ease' : 'none',
}
```

Re-enable animation on the next frame, and ignore clicks while a clone jump is pending, or fast clicking runs past the clones. With several slides per view, clone that many at each end.

### Interaction states

```mermaid
stateDiagram-v2
  [*] --> Resting
  Resting --> Dragging : pointer down and horizontal move
  Dragging --> Animating : release
  Resting --> Animating : arrow, dot, timer
  Animating --> Jumping : landed on a clone
  Jumping --> Resting : reset without transition
  Animating --> Resting : transition end
```

### Gestures

```ts
function onPointerDown(e: PointerEvent) { start = { x: e.clientX, y: e.clientY, t: e.timeStamp } }

function onPointerMove(e: PointerEvent) {
  if (!start) return
  const dx = e.clientX - start.x
  if (!locked && Math.abs(dx) < 8) return
  if (!locked && Math.abs(e.clientY - start.y) > Math.abs(dx)) { start = null; return } // vertical scroll
  locked = true
  viewport.setPointerCapture(e.pointerId)
  setDrag(dx)
}

function onPointerUp(e: PointerEvent) {
  if (!start || !locked) return reset()
  const dx = e.clientX - start.x
  const speed = Math.abs(dx) / (e.timeStamp - start.t)
  if (Math.abs(dx) > width * 0.25 || speed > 0.5) go(dx < 0 ? 1 : -1)
  reset()
}
```

CSS `touch-action: pan-y` lets the page scroll vertically while the component receives horizontal movement. Handle `pointercancel` too, and suppress the click after a drag.

## Data model

```ts
interface Slide { id: string; src: string; alt: string; width: number; height: number; href?: string }

interface Options {
  loop?: boolean
  slidesPerView?: number
  gap?: number
  autoPlayMs?: number
  index?: number
  defaultIndex?: number
  onIndexChange?: (index: number) => void
}
```

## API design

Besides props, expose an imperative handle for rare cases: `ref.current.goTo(3)`, `next()`, `previous()`. Emit `onIndexChange` once per real change, using the **real** index, never a clone position.

## Key flow: pressing next on the last slide

```mermaid
sequenceDiagram
  actor U as User
  participant B as Next button
  participant C as Carousel
  participant T as Track
  U->>B: click
  B->>C: go forward
  C->>T: animate to clone of first slide
  C-->>U: announce slide 1
  T-->>C: transition end
  C->>T: disable transition and jump to real first slide
  C->>T: enable transition on next frame
```

## Deep dives

### Image loading

Load the current slide eagerly (high priority if it is the page's LCP image), then neighbours, and lazy-load the rest. Give width and height or `aspect-ratio`. Use `srcset` so phones get small files. Decode before sliding in with `img.decode()` to avoid a blank frame.

### Autoplay

Pause on hover, on keyboard focus inside, while dragging, when the tab is hidden and when scrolled off screen. Provide a **visible pause button** for anything that moves automatically for more than a few seconds, and do not autoplay for users who prefer reduced motion.

```ts
useEffect(() => {
  if (paused) return
  const id = setTimeout(() => go(1), delay)
  return () => clearTimeout(id)
}, [position, paused, delay])
```

A timeout keyed to the position restarts the clock after manual navigation.

### Animation performance

Animate only `transform`, avoid reading layout during drag, update the style through a ref with `requestAnimationFrame` if re-rendering all slides is costly, and add `will-change` only while moving.

### Server rendering and resize

Render the first slide visible with CSS alone, so nothing jumps at hydration. Use percentages for offsets so a resize needs no calculation.

## Performance, accessibility and security

- Region with an accessible name and `aria-roledescription="carousel"`; each slide a group labelled "2 of 5".
- Hide off-screen slides and clones from assistive technology and tab order with `inert`.
- Arrows and dots are buttons with labels; mark the current dot.
- A polite live region announces changes **made by the user**, and stays quiet during autoplay.
- Left and right arrow keys when focus is inside; respect right-to-left direction.
- If slides come from content editors, validate link URLs and render text, not HTML.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Movement | Transform track | Scroll snap | No loop, simple needs |
| Loop | Clones | Reorder slides | Slides are heavy, such as video |
| Rendering | All slides, images lazy | Render three slides | Hundreds of items |
| State | Controlled or not | Internal only | Never for a library |

## Follow-up questions

### Hundreds of slides?

Render a window around the current position, key by id, and replace dots with a counter.

### Why does the video restart when looping?

A clone is a second element. Either avoid clones by reordering items with CSS `order`, or sync the clone's time.

### How would you test it?

Unit test the index math, test the component through roles and keyboard, simulate pointer events, and run a real browser test for transitions and touch.

## 60-second recap

State is just the **index**; the track moves with **transform**. Looping uses **edge clones** and a silent jump on transition end. **Pointer events** with axis locking give swipes, images load around the current slide, autoplay pauses whenever the user is engaged, and **inert** off-screen slides, labels and a pause button make it accessible.
