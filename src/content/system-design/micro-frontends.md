## What the interviewer is testing

Split a large web application so that **several teams can build and deploy independently**. The interviewer wants judgement: when this is worth it, how parts are composed, what is shared, how they communicate, and how you stop one part from breaking the rest.

## The whole flow at a glance

```flow
lanes: User | Shell app | Team apps | Servers
== A team releases
app | Cart team builds only its own app | No other team has to deploy
server | The build goes to the CDN as a new version
server | The manifest now points to it
== User opens the site
user | Opens the website
screen | Shows header and menu | Handles login and routing
user | Clicks "Cart"
screen | Reads the manifest to find the cart app
server | CDN sends the cart code
screen | Mounts it, sharing one React | ! Load fails: only this area errors
app | Cart app draws its page inside the shell
== Apps talk to each other
user | Adds an item on a product page
app | Product app sends an "item added" event
screen | Delivers it to whoever listens
screen | Header cart count updates
== Bad release
server | Point the manifest back to the old version | Rollback in minutes
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Why change? | Eight teams block each other on one release train |
| One framework? | React mostly, one legacy app |
| SEO needs? | Public pages need it, account area does not |
| Release frequency wanted? | Each team several times a day |
| How are domains split? | Catalogue, cart, checkout, account, support |

## Requirements

### Functional

- One product to the user: shared navigation and login.
- Each domain is developed and deployed on its own.
- Parts can react to each other's events.

### Non-functional

- A failure in one part does not take down the site.
- No large duplication of libraries.
- Consistent look and accessibility.
- Rollback of one part in minutes.

### Out of scope

Backend service split, organisation design.

## High-level design (HLD)

```mermaid
flowchart TB
  User["Browser"] --> CDN["CDN"]
  CDN --> Shell["Shell: layout, routing, auth, error handling"]
  Shell --> Manifest["Remote manifest<br/>name to versioned URL"]
  Shell -->|/products| Cat["Catalogue remote"]
  Shell -->|/cart| Cart["Cart remote"]
  Shell -->|/checkout| Pay["Checkout remote"]
  Shell -->|/account| Acc["Account remote"]
  Cat --> Shared["Shared: React, design system, SDK"]
  Cart --> Shared
  Pay --> Shared
  Acc --> Shared
  Cat <--> Bus["Typed event contract"]
  Cart <--> Bus
```

### Ways to compose

| Method | Independence | Cost | Fits |
| --- | --- | --- | --- |
| Separate apps by route | High | Full page load between domains | Distinct areas |
| Build-time packages | **Low**, host must rebuild | Simple | Shared libraries, not micro-frontends |
| Runtime module loading | High | Version coordination | One cohesive app |
| Server or edge fragments | High | Infrastructure | SEO and fast first paint |
| iframes | Very high isolation | Awkward sizing, routing and UX | Third-party or untrusted content |
| Web components | Framework neutral | State and server rendering need care | Mixed frameworks |

Choose **runtime module loading split by route** here. Mention that a **well-structured monorepo** is often the better answer for fewer teams.

## Low-level design (LLD)

### The contract of a remote

```ts
export interface RemoteModule {
  mount(element: HTMLElement, context: ShellContext): () => void   // returns unmount
}

export interface ShellContext {
  basePath: string
  user: { id: string; roles: string[] } | null
  navigate(path: string): void
  getToken(): Promise<string>
  events: EventBus<Events>
  logger: Logger
}
```

A small `mount` contract works with any framework and keeps coupling visible.

### Loading with isolation

```mermaid
stateDiagram-v2
  [*] --> Resolving : route matched
  Resolving --> Loading : manifest entry found
  Loading --> Mounted : mount succeeds
  Loading --> Failed : network or timeout
  Resolving --> Failed : unknown remote
  Mounted --> Failed : runtime error
  Failed --> Loading : retry
  Mounted --> Unmounted : route left
  Unmounted --> [*]
```

```tsx
function RemoteRoute({ name }: { name: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState<Error>()
  const context = useShellContext()

  useEffect(() => {
    let cleanup: (() => void) | undefined
    let cancelled = false
    withTimeout(loadRemote(name), 8000)
      .then((remote) => { if (!cancelled) cleanup = remote.mount(host.current!, context) })
      .catch(setError)
    return () => { cancelled = true; cleanup?.() }
  }, [name, context])

  return error ? <RemoteError name={name} /> : <div ref={host} />
}
```

An error boundary in the shell does not catch errors from a **separate root** mounted this way, so each remote needs its own boundary, plus global error reporting tagged by remote.

### Pieces of the platform

```mermaid
classDiagram
  class Shell {
    +route(path)
    +mountRemote(name)
  }
  class Registry {
    +resolve(name) Entry
  }
  class EventBus {
    +publish(type, payload)
    +subscribe(type, handler)
  }
  class AuthService {
    +getToken()
    +logout()
  }
  Shell --> Registry
  Shell --> AuthService
  Shell --> EventBus
```

## Data model

```json
{
  "cart": { "url": "https://cdn.example.com/cart/4f2a1c/remoteEntry.js", "contract": "2" },
  "checkout": { "url": "https://cdn.example.com/checkout/91be07/remoteEntry.js", "contract": "2" }
}
```

Each build is **immutable** under its own path. Deploy means updating the manifest; rollback means pointing back. A canary gives a share of users a different manifest.

## API design

The important APIs are between teams:

- **Events** with names, versions and typed payloads, such as `cart.item-added.v1`.
- **URLs** as the main way to pass state between domains.
- **Shared packages** for the design system, analytics and auth client.
- No remote imports another remote's internals or shares a global store.

## Key flow: visiting checkout

```mermaid
sequenceDiagram
  actor U as User
  participant S as Shell
  participant M as Manifest
  participant C as CDN
  participant R as Checkout remote
  U->>S: open checkout
  S->>M: resolve checkout
  M-->>S: versioned entry URL
  S->>C: load entry and chunks
  alt loaded
    C-->>S: module
    S->>R: mount with context
    R-->>U: checkout screen
  else failed
    S-->>U: error with retry, navigation still works
  end
```

## Deep dives

### Sharing dependencies

With module federation, declare React as a **shared singleton** with a compatible version range. Two copies of React increase size and break hooks if one component is rendered by the other copy. Share only what must be single or is large; sharing everything recreates coupled releases. Upgrades need a plan, since all remotes in one page must agree.

### CSS isolation

Scope styles with CSS Modules or prefixes, ban global element selectors in remotes, let the shell own resets and tokens. Shadow DOM isolates strongly but complicates theming, popovers and some libraries.

### State and communication

Prefer URL, then events, then a shell service. Events are notifications; a remote that starts late must be able to **ask for current state**, for example the cart count from an API, since it missed earlier events.

### Performance

Preload the next likely remote, keep the shell tiny, set a size budget per team and watch for duplicate libraries. Measure Core Web Vitals per remote so ownership is clear.

### Testing and releases

Each team tests alone against a stable shell mock, publishes contract tests, and a few end-to-end tests cover critical journeys against the production manifest before promotion.

## Performance, accessibility and security

- The shell owns landmarks, focus on route change, titles and the skip link; remotes follow the design system.
- All remotes run with **the same origin's power**: a compromised one can read anything the page can. Restrict script sources with a Content Security Policy, protect the manifest and pipelines, and keep tokens in HttpOnly cookies where possible.
- Use iframes with a narrow message contract for untrusted code.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Architecture | Micro-frontends | Modular monolith | Few teams, shared releases are fine |
| Composition | Runtime by route | Server fragments | SEO and first paint dominate |
| Sharing | Few singletons | Nothing shared | Independence matters more than size |
| Communication | URL and events | Global store | Parts are really one domain |
| Isolation | Same page | iframe | Code is not trusted |

## Follow-up questions

### When would you refuse to use micro-frontends?

A small team, tightly connected features, or a problem that is really slow builds or unclear code ownership, which cheaper tools solve.

### How do you migrate a monolith?

Put a shell in front, move one low-risk route first, run old and new side by side, and retire old code as each domain moves.

### A shared library needs a breaking upgrade. How?

Support both versions for a window, loading separately if safe, upgrade remotes one at a time and remove the old one. For React in one page, coordinate or isolate by route with full page loads.

## 60-second recap

Use micro-frontends for **team independence**, not fashion. A thin **shell** owns routing, auth and errors, reads a **manifest** of immutable builds and mounts **route-level remotes** through a small contract. Share only a few singletons, communicate through **URLs and events**, isolate failures and styles, deploy and roll back by manifest, and treat every remote as part of the security boundary.
