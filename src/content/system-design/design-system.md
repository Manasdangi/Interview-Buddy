## What the interviewer is testing

Design a component library used by many teams. The focus shifts from servers to **architecture and API design: tokens, theming, composable components, accessibility, packaging, versioning and adoption**. Expect to design one or two components in detail.

## The whole flow at a glance

```flow
lanes: People | Library | Automation | Product apps
== Create a component
user | Designer sets tokens | Colours, spacing, type
screen | Tokens become CSS variables
user | Developer builds a Button | Behaviour, styles, accessibility
screen | Adds docs and live examples
user | Opens a pull request
== Check and release
app | Runs tests, accessibility and visual checks | ! Any check fails: fix and rerun
user | Core team reviews the API
app | Publishes a new version | Semantic version and change notes
== Use it
server | App installs the new version
server | Imports only the components it uses | Smaller bundle
server | Theme changes token values | Component code stays the same
user | Team reports a bug or a need | The cycle starts again
```

## Questions to ask first

| Question | Assumed answer for this design |
| --- | --- |
| Who uses it? | About ten product teams, all React |
| Multiple brands or themes? | Two brands, each light and dark |
| Existing code? | Several apps with their own buttons and modals |
| Platforms? | Web now; mobile may follow |
| Team size? | A small core team with contributions from others |

## Requirements

### Functional

- Tokens for colour, type, spacing, radius and motion.
- Core components: button, input, select, modal, tooltip, tabs, table.
- Theming per brand and mode.
- Documentation with live examples.

### Non-functional

- Accessible by default.
- Apps pay only for what they import.
- Upgrades are predictable.
- Works with server rendering.

### Out of scope

Product-specific widgets, a visual design tool, native mobile components.

## High-level design (HLD)

```mermaid
flowchart TB
  Design["Design tool variables"] --> TokenSrc["Token source (JSON)"]
  TokenSrc --> Build["Token build"]
  Build --> CSS["CSS variables"]
  Build --> TS["TypeScript constants"]
  CSS --> Primitives["Primitives: Box, Text, Stack"]
  TS --> Primitives
  Behaviour["Headless behaviour<br/>focus, keyboard, ARIA"] --> Components["Components"]
  Primitives --> Components
  Components --> Patterns["Patterns: form field, empty state"]
  Patterns --> Package["Published packages"]
  Package --> Apps["Product apps"]
  Package --> Docs["Documentation site"]
```

| Layer | Changes | Contains |
| --- | --- | --- |
| Tokens | Often, by designers | Values only |
| Primitives | Rarely | Layout and typography building blocks |
| Headless behaviour | Rarely | State, keyboard and ARIA with no styles |
| Components | Regularly | Behaviour plus styles and variants |
| Patterns | By product need | Common compositions |

Dependencies point **downwards only**.

### Token tiers

```mermaid
flowchart LR
  G["Global<br/>blue-600"] --> S["Semantic<br/>color-action-primary"]
  S --> C["Component<br/>button-bg"]
  Brand["Brand or dark theme"] -.->|remaps| S
```

Components use **semantic** tokens, so a theme changes mappings and no component code.

```css
:root { --blue-600: #2563eb; --color-action: var(--blue-600); }
[data-theme='dark'] { --color-action: #60a5fa; }
.btn { background: var(--btn-bg, var(--color-action)); }
```

## Low-level design (LLD)

### Component API principles

- Extend native element props and forward refs.
- Support controlled and uncontrolled use.
- Prefer **composition** to a long list of flags.
- Name variants by intent (`variant="danger"`), not by colour.
- Make the accessible choice the required one, for example a label for icon buttons.

```ts
type ButtonProps = React.ComponentPropsWithRef<'button'> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}

function Button({ variant = 'primary', size = 'md', loading, children, type = 'button', ...rest }: ButtonProps) {
  return (
    <button {...rest} type={type} aria-busy={loading || undefined}
      aria-disabled={loading || rest.disabled || undefined}
      onClick={loading ? (event) => event.preventDefault() : rest.onClick}
      className={cx('btn', `btn-${variant}`, `btn-${size}`, rest.className)}>
      {loading && <Spinner aria-hidden />}
      {children}
    </button>
  )
}
```

### Compound component: Modal

```mermaid
classDiagram
  class Modal {
    +open boolean
    +onOpenChange(open)
    -titleId string
  }
  class ModalTrigger {
    +onClick()
  }
  class ModalContent {
    +trapFocus()
    +closeOnEscape()
  }
  class ModalTitle {
    +id string
  }
  class useControllableState {
    +value
    +setValue(next)
  }
  Modal *-- ModalTrigger
  Modal *-- ModalContent
  ModalContent *-- ModalTitle
  Modal ..> useControllableState
```

```tsx
<Modal open={open} onOpenChange={setOpen}>
  <Modal.Trigger>Delete</Modal.Trigger>
  <Modal.Content>
    <Modal.Title>Delete project?</Modal.Title>
    <p>This cannot be undone.</p>
    <Modal.Close>Cancel</Modal.Close>
  </Modal.Content>
</Modal>
```

The parts share state through context. Teams rearrange them without new props.

```ts
function useControllableState<T>(value: T | undefined, fallback: T, onChange?: (v: T) => void) {
  const [inner, setInner] = useState(fallback)
  const controlled = value !== undefined
  const current = controlled ? value : inner
  const set = (next: T) => {
    if (!controlled) setInner(next)
    onChange?.(next)
  }
  return [current, set] as const
}
```

### Modal behaviour

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Opening : trigger
  Opening --> Open : move focus inside, make page inert
  Open --> Closing : escape, close button, backdrop
  Closing --> Closed : restore focus to trigger
```

The native `<dialog>` element gives much of this; check each requirement against it before writing your own.

## Data model

```ts
// tokens.json, simplified
{
  "color": {
    "blue": { "600": { "value": "#2563eb" } },
    "action": { "primary": { "value": "{color.blue.600}", "dark": "{color.blue.400}" } }
  },
  "space": { "2": { "value": "8px" } }
}
```

One source generates every format, so design and code cannot drift silently.

## API design

The "API" here is the package surface:

```text
@acme/tokens          CSS variables and typed constants
@acme/icons           one module per icon
@acme/react           components, with entry points such as @acme/react/button
@acme/codemods        automated upgrades
```

- Ship ES modules with types, mark `sideEffects` correctly, and keep React a peer dependency.
- Import CSS per component or ship small predictable stylesheets.
- Anything not exported is private and free to change.

## Key flow: releasing a change

```mermaid
sequenceDiagram
  actor Dev as Contributor
  participant PR as Pull request
  participant CI as CI checks
  participant Rev as Core team
  participant Reg as Package registry
  participant App as Product app
  Dev->>PR: code, story, docs, change note
  PR->>CI: run
  CI->>CI: types, unit, accessibility, visual diff, size budget
  CI-->>PR: results
  Rev->>PR: review API and design
  PR->>Reg: merge and publish with semantic version
  Reg-->>App: automated upgrade pull request
  App->>App: tests and visual check
```

## Deep dives

### Styling approach

| Approach | Strength | Cost |
| --- | --- | --- |
| CSS Modules plus variables | No runtime, works everywhere | Variants need manual work |
| Utility classes | Fast, consistent | Consumers must share the build setup |
| Zero-runtime CSS in TypeScript | Typed variants, static CSS | Build plugin |
| Runtime CSS-in-JS | Dynamic and flexible | Runtime cost, awkward with server components |

For a library, prefer **static CSS with variables**.

### Escape hatches

Offer `className`, CSS variables per component and a way to change the rendered element. Without these, teams copy the component. Too many make upgrades impossible, so document which are stable.

### Testing

Unit tests for behaviour with queries by role; automated accessibility checks (they catch only part of the problems); manual keyboard and screen reader checks for complex widgets; **visual regression** for every variant and theme.

### Versioning and migration

Semantic versions, a changelog, deprecation warnings before removal, **codemods** for breaking changes, and a support window for the old major version.

### Adoption and governance

A library succeeds when teams choose it. Publish a contribution path, office hours and a clear rule for what belongs in the library: used by at least two teams, designed and accessible. Measure usage and which props are overridden.

## Performance, accessibility and security

- Per-component imports and a size budget in CI.
- Follow WAI-ARIA authoring patterns; visible focus; contrast checked **per theme**; respect reduced motion; support right-to-left with logical CSS properties.
- No `dangerouslySetInnerHTML` APIs; validate link `href` values; review dependencies, because every consumer inherits them.

## Trade-offs

| Decision | Option chosen | Alternative | Choose the alternative when |
| --- | --- | --- | --- |
| Behaviour | Adopt a headless library | Build from scratch | A need the libraries cannot meet |
| API | Compound components | Config props | The structure is strictly fixed |
| Packages | One package, many entry points | Package per component | Teams need independent versions |
| Styling | Static CSS | Runtime CSS-in-JS | Highly dynamic styles |
| Ownership | Core team plus contributions | Central only | Very small organisation |

## Follow-up questions

### A team needs a variant that does not exist. What do you do?

Ask what problem it solves. If general, add it as a variant. If local, compose from primitives in their app and revisit if a second team needs it.

### How do you theme with server rendering without a flash?

Set the theme attribute on the server from a cookie, or with a tiny inline script before first paint.

### How do you know the system is working?

Share of UI built from it, accessibility defects, time to build a screen, upgrade lag per app and bundle size.

## 60-second recap

**Tokens** (global, semantic, component) feed CSS variables so themes need no code change. **Headless behaviour** gives accessibility; components add styles with **composable APIs**, controlled or uncontrolled. Ship tree-shakeable ES modules with static CSS, test behaviour, accessibility and visuals in CI, version with codemods, and treat **adoption** as part of the design.
