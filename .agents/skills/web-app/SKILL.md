---
name: web-app
description: Build, style, localize, wire APIs, and verify `apps/web` (Astro 7 SSR + SolidJS islands + UnoCSS + Ark UI + fanee i18n + Eden Treaty). Use when adding or modifying pages, UI primitives, SolidJS islands, `@lib/api` wrappers, or `locale/` keys. Skip for backend handlers, crawler pipelines, deployment configs, or `apps/docs` markdown documentation.
---

# Building `apps/web` Features

Follow CVSA's shared design-system workflow, compile-time i18n discipline, and human-in-the-loop GUI boundary across `apps/web`. Read [Shared UI Design Language](references/ui-design-language.md) before modifying visual components or layouts, and [Human-in-the-loop GUI Collaboration](../../../apps/docs/content/engineering/practices/ui-collaboration.md) for the agent/human review boundary.

## 1. Stack & Directory Layout

`apps/web` runs Astro 7 SSR (`@astrojs/node`) with SolidJS interactive islands (`@astrojs/solid-js`), UnoCSS (`uno.config.ts`), `@ark-ui/solid`, `lucide-solid`, `fanee` compile-time i18n, `@elysiajs/eden` via `import type { App } from "@api-contract"`, and Vitest:

- `src/pages/`: Astro routes, SSR loaders, and page shells (including `src/pages/design-system/`).
- `src/components/ui/`: Shared base primitives (`Button`, `Badge`, `Card`, `DataTable`, `DateField`, `DurationField`, `List`, `Menu`, `Modal`, `NumberField`, `Radio`, `Select`, `Slider`, `Switch`, `Table`, `Tabs`, `TagInput`, `TextArea`, `TextField`, `Toast`, `controlStyles.ts`).
- `src/components/layout/`, `src/components/typography/`, `src/components/icon/`, `src/components/pages/`: Layout shells, typography helpers, icons, and feature-specific page islands.
- `src/lib/api/`: Typed Eden Treaty client (`treaty.ts`, `result.ts`, and domain wrappers).
- `src/lib/i18n/`: Compile-time `fanee` SSR/client bridge (`server.ts`, `client.ts`, `isomorphic.ts`, `namespaces.ts`).
- `src/lib/theme.ts` & `src/lib/cn.ts`: Semantic CSS color variables and token-aware class merging.

## 2. Design-System-First Workflow & Styling

- **Extend primitives before feature pages**: Add or evolve shared capabilities in `src/components/ui/*` and preview them in `src/pages/design-system/` (`src/components/pages/design-system/`) before consuming them in feature pages. Never stack ad-hoc CSS overrides in business pages to patch around missing primitive variants.
- **Class merging (`cn()`)**: Always combine classes with `cn()` from `@lib/cn` (extended `tailwind-merge` aware of CVSA `font-*`, `text-*`, and `tracking-*` tokens). Never import `clsx` directly. In `.astro` components, compute merged classes with `cn()` in frontmatter rather than using `class:list`.
- **Variants and sizing (`cva()`)**: Declare component variants with `cva()` + `VariantProps` from `class-variance-authority`, and apply uniform control heights with `controlSizeClass` from `src/components/ui/controlStyles.ts`.
- **Design tokens & visual rules**: Follow [Shared UI Design Language](references/ui-design-language.md) for typography (`ts-*`), colors (`src/lib/theme.ts`), tables, charts, Bilibili images, and UI copy.

## 3. File Sizing & JSX Nesting

- **Line-count caps**: Check `wc -l` before adding code to an existing `.ts`/`.tsx`/`.astro` file. Keep entrypoints and page shells under **150 lines**, and production modules within **400–500 lines**.
- **JSX nesting cap (`<= 5` levels)**: Keep real JSX nesting inside every component to at most 5 levels. Extract a dedicated typed child component file instead of burying deep trees in local JSX variables or inline render helpers (`const renderRow = () => ...`).

## 4. SolidJS Reactivity, SSR Hydration & URL State

- **Preserve reactive props**: Never destructure reactive `props` (`const { value } = props`). Use `splitProps` / `mergeProps` and access `props.*` or `local.*` inside reactive getters or JSX expressions.
- **Single evaluation of `props.children`**: Never evaluate `props.children` more than once during render (for example, checking truthiness before rendering it). Resolve once via `children(() => props.children)` or pass it directly once.
- **`OverlayScrollbars` in flex containers**: `OverlayScrollbars` injects viewport wrapper DOM nodes. Never assume direct parent-to-child flex relationships across its root; propagate `min-h-0` and `flex-1` explicitly on scroll boundaries.
- **Avoid broad `[data-state="closed"]` exit rules**: Never attach exit-opacity or display-hiding CSS to generic `[data-state="closed"]` selectors; scope transition selectors to the specific Ark UI data-part (`[data-scope="..."][data-part="..."]`) so unrelated widgets or hydrated subtrees do not flash invisible.
- **URL parameter discipline**: Either wire consistent bidirectional URL-state sync across a dashboard/view (reading on mount and updating history cleanly on change) or keep view state purely in-memory. Never introduce isolated one-way `?param=` hacks (see [Product ADR 0002](../../../apps/docs/content/products/decisions/0002-crawler-panel-ux-metrics-and-url-state.md)).

## 5. Typed API Wiring (`@lib/api` & `@api-contract`)

See [ADR 0002: Layered Architecture, Contracts & Eden](../../../apps/docs/content/decisions/0002-layered-architecture-contracts-and-eden.md).

- **Domain wrappers only**: Place wrappers in `src/lib/api/<module>.ts` and export them on `api` in `src/lib/api/index.ts`. Components call `api.<module>.<action>(...)`, never raw `fetch` or `getEdenClient()`.
- **Type-only `@api-contract`**: `src/lib/api/treaty.ts` imports `import type { App } from "@api-contract"`. Keep it strictly type-only (`verbatimModuleSyntax`); never add `@cvsa/backend` to `apps/web/package.json`.
- **Shared transport guarantees**: Do not attach `x-locale`, `accept-language`, or `credentials: "include"` per call—`treaty.ts` injects them automatically and captures `x-trace-id` (with body `traceId` fallback). Map typed `ApiResult` error codes to UI states instead of parsing raw response bodies.

## 6. Compile-Time i18n (`fanee`)

See [ADR 0004: Compile-Time i18n with fanee](../../../apps/docs/content/decisions/0004-compile-time-i18n-with-fanee.md) and [ADR 0016: Design System Tokens & Generic fanee Boundary](../../../apps/docs/content/decisions/0016-design-system-tokens-and-generic-fanee-boundary.md).

- **Modular namespaces**: Organize feature copy into scoped business namespaces (for example `crawler:discovery`, `crawler:metrics`, `crawler:network`, `crawler:settings`, `crawler:tasks`, `crawler:video` in `src/lib/i18n/namespaces.ts`). Keep parent namespaces minimal because child namespaces automatically inherit parent keys.
- **Server vs. island APIs**: Use `i18nServer.getT` (`baseNamespace: "web"`) in `.astro` files and `getComponentT(namespace)` (`baseNamespace: "web:client"`) from `@lib/i18n/isomorphic` in SolidJS modules; verify the owning `.astro` page loads every required namespace.
- **Strict MF2 interpolation**: Use MessageFormat 2 syntax (`{$var}`) for parameters—never `{var}` paired with manual `.replace()`.
- **Per-key fallback & shared verbs**: Rely on per-key fallback to the `zh-CN` source locale rather than dropping bundles. Reuse concise shared keys (`common.add`, `common.save`, `common.delete`, `common.cancel`) instead of duplicating verb strings across feature namespaces.
- **No backend-localized prose**: Never display raw localized strings returned by backend endpoints; map structured error codes or enum values to `fanee` keys in `apps/web`.
- **Keep `locale/` synced**: After adding, editing, or removing keys, run `bun run i18n:check && bun run i18n:unused` from the repository root.

## 7. Human-in-the-Loop GUI Boundary & Verification

Follow [Human-in-the-loop GUI Collaboration](../../../apps/docs/content/engineering/practices/ui-collaboration.md):

- **No unrequested dev servers or browsers**: Agents own structure, reactivity, API wiring, static checks, and logic/contract tests; humans inspect layout, spacing, and visual feel. Never launch dev servers or browsers to self-approve UI unless explicitly asked.
- **No brittle regex token tests**: Do not author ad-hoc regex design-token gatekeeper tests that grep source files for class strings. Focus tests on component state transitions, `@lib/api` contract behavior, and i18n/type checks.

Run before concluding changes in `apps/web`:

```bash
bun run --cwd apps/web typecheck
bun run --cwd apps/web test
bun run --cwd apps/web build
bun run ci
bun run i18n:unused
```
