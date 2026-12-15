# UI, Interaction, and Visual Design

Use this module when the reviewed target contains `apps/web` (Astro SSR pages, SolidJS islands, UnoCSS styling, `fanee` i18n, `@lib/api` / `@api-contract`) or interactive components in `apps/docs`. Route frontend implementation standards and GUI review boundaries directly to [web-app](../../web-app/SKILL.md), [UI Collaboration](../../../../apps/docs/content/engineering/practices/ui-collaboration.md), [Style Guide](../../../../apps/docs/content/engineering/practices/style-guide.md), and [apps/web/AGENTS.md](../../../../apps/web/AGENTS.md) (never launch dev servers or browsers unless the user explicitly asks).

## 1. Domain Software Comparison (Catalog, Curation, and Ops Workflows)

- **Observation targets**:
  - Core pages, filter bars, search/autocomplete controls, catalog detail views (songs, artists, singers, voicebanks), annotation/curation queues, invitation/auth modals, and crawler admin dashboards compared against established music/media archives (such as VocaDB, MusicBrainz, AniList) and standard editorial/ops dashboards.
  - Unintentional ergonomic regressions where routine catalog browsing, annotation labeling, or crawler inspection requires extra clicks, hides essential status/actions, or breaks keyboard-first curation speed.
- **Investigation method**:
  - For each significant UI element or workflow in scope, compare four things explicitly: (1) how established catalog or editorial tools structure the element/workflow, (2) how they handle edge cases and bulk/keyboard flows, (3) what this implementation does, and (4) where divergence hurts ergonomics or clarity.
  - Separate borrowed interaction mechanics (good) from off-token arbitrary styling or decorative chrome (which violates CVSA's semantic token system).
- **Consequence and exclusion guardrails**:
  - Never demand wholesale feature parity with unrelated platforms or invent new top-level navigation surfaces. Report divergences that slow core browsing, curation, or operations workflows or confuse user expectations.

## 2. Continuous Boundary Regimes (Viewport, Locale, Density, and Time)

- **Observation targets**:
  - Layout, typography, and numeric formatting across continuous boundary sweeps: mobile-to-wide viewports, Chinese vs. English vs. Traditional Chinese (`zh.` / `en.` + OpenCC) label length expansion, very long Vocaloid song titles / multi-artist / multi-singer credit lists, empty/loading/error states, high-density curation tables, and crawler chart time ranges (`5m` to `24h+`).
  - Flex/grid overflow traps (`min-w-0`, `min-h-0`, `truncate` vs. wrapping), horizontal overflow inside scroll containers, clipped controls in narrow headers, and layout shifts when live metrics or pagination update (`tabular-nums`, reserved slot widths).
- **Investigation method**:
  - Inspect UnoCSS layout chains, responsive breakpoints, formatter utilities, chart axis/step formatting, and empty/error branch templates rather than assuming medium-length happy-path strings.
  - Check whether sibling views displaying view counts, dates, or durations share consistent formatters and numeric alignment.
- **Consequence and exclusion guardrails**:
  - Static review can catch missing `min-w-0`/`min-h-0`, broken formatters, missing empty/error states, and token violations, but cannot judge aesthetic polish or interactive feel—always declare visual and interactive verification as a read-only blind spot for human reviewers per [UI Collaboration](../../../../apps/docs/content/engineering/practices/ui-collaboration.md).

## 3. Interaction State Machines and SolidJS Reactivity

- **Observation targets**:
  - SolidJS reactivity bugs: destructuring props (breaking fine-grained reactivity), stale closures inside effects/event handlers, missing cleanup in `onCleanup`, effects mutating signals into feedback loops, and SSR-vs-client hydration mismatches between Astro shells and SolidJS islands (`client:load`, `client:idle`, `client:visible`).
  - Async race conditions when rapid filter/search/pagination inputs resolve out of order and overwrite newer results, URL query-parameter sync drift (back/forward navigation breaking state), multi-step modal/drawer focus trapping and `Escape` recovery, and global keyboard shortcuts firing while typing inside `<input>`/`<textarea>`/`contenteditable`.
- **Investigation method**:
  - Trace interactive flows (search -> filter -> paginate, open modal -> submit -> error/retry -> close, curation approve/reject -> next item) across Astro route entrypoints and SolidJS islands.
  - Check `createResource` / async fetches for cancellation or request-version guards and verify `ApiResult` error paths preserve `traceId` for user troubleshooting.
- **Consequence and exclusion guardrails**:
  - Focus on reactivity loss, hydration breakage, out-of-order overwrites, trapped focus, swallowed typing, or lost user edits rather than stylistic preferences.

## 4. Design Tokens, Copy Restraint, and `fanee` i18n Parity

- **Observation targets**:
  - Adherence to CVSA's semantic design tokens (`ts-*`, `bg-surface`, `text-primary`, `border-border`, `bg-scrim`) via `@lib/cn` (`cn()`, `cva()`) instead of raw hardcoded hex/palette classes, decorative wrapper bloat, redundant badges, or instructional clutter.
  - Compile-time `fanee` i18n discipline (`decisions/0004`): hardcoded visible UI strings bypassing `fanee`, unused or missing locale keys (`bun run i18n:check`), broken domain language routing (`zh.` / `en.`), raw internal schema/enum identifiers leaking into visible copy, or middle-dot/semicolon compression glue in UI strings.
- **Investigation method**:
  - Run read-only `bun run i18n:check` and inspect touched components, `locale/` dictionaries, and `design-tokens.test.ts`.
  - Check light/dark surface contrast tokens and raw native form elements that clash with themed surfaces.
- **Consequence and exclusion guardrails**:
  - Do not nitpick intentional minimal styling; report concrete token violations, untranslated or raw-identifier UI strings, broken `fanee` keys, or accessibility/contrast defects.

## 5. API Contracts, Component Reuse, and Client Trust Boundaries

- **Observation targets**:
  - Bypassing `@lib/api` / `@api-contract` Eden Treaty wrappers with ad-hoc `fetch()` calls or hand-copied DTO interfaces that drift from `@cvsa/contracts` and `apps/backend`.
  - Rebuilding existing UI primitives inside `apps/web/src/components/` instead of reusing shared primitives, or leaking auth cookies, admin-only controls, or raw error internals into unauthenticated SSR output.
  - Unsafe HTML injection (`innerHTML` / Astro `set:html`) of untrusted Bilibili metadata (`title`, `description`, `<em class="keyword">` markup) or user-submitted text without sanitization.
- **Investigation method**:
  - Trace data flow from `@lib/api` (`treaty.ts`, `settle()`, `x-trace-id` extraction) into islands and Astro SSR loaders, and scan for raw `fetch`, `innerHTML`, `set:html`, or duplicated primitives.
- **Consequence and exclusion guardrails**:
  - Apply the wheel-reinvention evidence threshold: flag custom UI primitives when they bypass existing shared primitives in `apps/web`, miss keyboard/focus edge cases, or duplicate state management.
