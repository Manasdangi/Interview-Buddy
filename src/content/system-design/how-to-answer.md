## What a frontend system design round is

You get an open prompt such as "design a news feed" and about 45 to 60 minutes. Nobody expects working code or one correct answer. The interviewer wants to see whether you can turn a vague product idea into a plan that a team could build, and whether you can explain **why** you chose one option over another.

A backend system design round is mostly about servers, databases and traffic. The frontend round is about everything that happens **in the browser or app**: how screens are split into components, where state lives, how data is fetched and cached, how the page stays fast, usable and safe, and what the client needs from the API.

| Signal | What a strong candidate does |
| --- | --- |
| Problem framing | Asks questions, writes requirements, and says what is out of scope |
| Architecture | Draws clear boxes with one responsibility each and shows how data moves |
| Detail | Goes deep on the two or three hardest parts instead of listing every buzzword |
| Trade-offs | Names an alternative and says when it would be the better choice |
| User care | Covers loading, empty, error, offline, slow-network and keyboard cases unprompted |
| Communication | Thinks aloud, checks in, and keeps track of time |

## A 45-minute plan

```mermaid
flowchart TB
  A["1. Clarify<br/>5 min"] --> B["2. Requirements<br/>5 min"]
  B --> C["3. High-level design<br/>8 min"]
  C --> D["4. Data model and API<br/>8 min"]
  D --> E["5. Low-level design<br/>7 min"]
  E --> F["6. Deep dives<br/>10 min"]
  F --> G["7. Wrap up<br/>2 min"]
```

1. **Clarify.** Who uses it, on which devices, how big does it get, what matters most?
2. **Requirements.** Write three to six functional requirements and the non-functional ones that will shape the design.
3. **High-level design (HLD).** Draw the main parts: views, controllers, client store, data layer, server, CDN.
4. **Data model and API.** List the entities the client keeps and the endpoints or events it needs.
5. **Low-level design (LLD).** Pick the central component. Show its tree, interfaces and core logic.
6. **Deep dives.** Solve the hard problems: performance, real time, consistency, offline, accessibility.
7. **Wrap up.** Summarise, name the risks, say what you would build next.

Treat the times as a guide. If the interviewer pulls you toward one topic, follow them.

## HLD and LLD

```mermaid
flowchart TB
  subgraph HLD["High-level design: which parts exist and how they talk"]
    direction LR
    U["UI layer"] --> S["State and cache"]
    S --> N["Network layer"]
    N --> API["Backend and CDN"]
  end
  subgraph LLD["Low-level design: how one part works inside"]
    direction LR
    C["Component tree"] --> I["Props and interfaces"]
    I --> L["Algorithms and state machines"]
  end
  HLD --> LLD
```

| | High-level design | Low-level design |
| --- | --- | --- |
| Question it answers | What are the pieces? | How does this piece work? |
| Typical output | Architecture and data-flow diagrams | Component tree, types, class or state diagrams, pseudocode |
| Example | "A feed store sits between the list and the API" | "The store keeps posts by id and an ordered list of ids" |
| Common mistake | Jumping into hooks before the picture exists | Staying vague and never showing an interface |

## Questions that fit almost every prompt

- **Users and platform:** consumers or internal staff? Mobile web, desktop, or both? Which browsers?
- **Scale on the client:** how many items on one screen, how often do they change, how long is a session?
- **Priority:** what is the one thing that must feel instant?
- **Network:** do slow or offline users matter?
- **Discovery:** must search engines index it?
- **Compliance:** logins, payments, personal data, accessibility level, languages?

## Building blocks you should be able to explain

### Rendering strategies

| Strategy | How it works | Use it when | Watch out for |
| --- | --- | --- | --- |
| Client-side rendering (CSR) | Browser downloads JavaScript, then builds the page | Logged-in tools such as dashboards and editors | Slow first view on weak devices |
| Server-side rendering (SSR) | Server sends HTML for each request, then the page hydrates | Fresh, indexable, personalised pages | Server cost, hydration delay |
| Static generation (SSG) | HTML is built ahead of time and served from a CDN | Content that changes rarely | Stale pages, long builds |
| Incremental regeneration | Static pages rebuilt in the background after a time limit or event | Large catalogues | Briefly stale data |
| Streaming with server components | HTML arrives in parts; some components never ship JavaScript | Mixed static and interactive pages | Framework complexity |

### Getting data to the client

| Technique | Direction | Good for | Cost |
| --- | --- | --- | --- |
| Request and response | Client asks | Most reads and writes | Not live |
| Polling | Client asks on a timer | Rare updates, simple setups | Wasted requests |
| Long polling | Server holds the request open | Fallback where streaming is blocked | Awkward to operate |
| Server-Sent Events (SSE) | Server to client | Feeds, notifications, progress | One direction, text only |
| WebSocket | Both ways | Chat, collaboration, games | Reconnect and scaling work is yours |

### Pagination

- **Offset** (`?page=3`) is simple and lets users jump, but items shift when data is inserted, so rows repeat or disappear.
- **Cursor** (`?after=abc`) stays stable while data changes and is the usual choice for infinite feeds. You cannot jump to page 40.

### Where state lives

| Kind of state | Example | Home |
| --- | --- | --- |
| Local UI | Is the menu open? | Component state |
| Shared client | Theme, cart drawer | Context or a small store |
| Server data | Posts, products | A query cache keyed by request, with expiry |
| URL | Filters, selected tab | The address bar, so it can be shared |
| Durable | Drafts, offline data | `IndexedDB` (small preferences in `localStorage`) |

### Performance vocabulary

Google's Core Web Vitals are the shared language. A "good" experience at the 75th percentile means:

| Metric | Measures | Good |
| --- | --- | --- |
| LCP (Largest Contentful Paint) | When the main content appears | 2.5 s or less |
| INP (Interaction to Next Paint) | How quickly the page responds to input | 200 ms or less |
| CLS (Cumulative Layout Shift) | How much the layout jumps | 0.1 or less |

The usual tools: split code by route, preload the critical resources, compress and resize images, cache on a CDN, virtualize long lists, move heavy work to a Web Worker, and break long tasks so input is not blocked.

### Security basics

- **Cross-site scripting (XSS):** never insert untrusted HTML; sanitise it, and add a Content Security Policy.
- **Cross-site request forgery (CSRF):** use `SameSite` cookies and anti-forgery tokens for state-changing requests.
- **Tokens:** an `HttpOnly`, `Secure` cookie keeps scripts from reading a session. Anything in `localStorage` is readable by injected script.
- **Never trust the client:** prices, permissions and limits are checked on the server.

## Mistakes that cost offers

- Drawing a solution before asking a single question.
- Naming libraries instead of explaining behaviour. "I will use a query library" is only the start.
- Spending twenty minutes on the backend.
- Describing only the happy path.
- Claiming one option is best with no trade-off.
- Going silent. Say what you are weighing, even when unsure.

## How to practise

1. Pick a question here and set a 45-minute timer.
2. Write your own requirements and draw the HLD on paper **before** reading.
3. Compare with the article and note what you missed.
4. Say the 60-second recap aloud without looking.
5. Repeat it a few days later, then mark it revised.
