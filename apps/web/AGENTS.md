# Web Instructions (`apps/web`)

Owns Astro SSR pages (`src/pages/`), SolidJS islands (`src/components/`), UnoCSS design tokens (`uno.config.ts`, `src/lib/theme.ts`), compile-time `fanee` MF2 i18n (`src/lib/i18n/`), and the typed API layer (`src/lib/api/`).

Load `web-app` and `verify-and-test`, and read [UI Collaboration](../../apps/docs/content/engineering/practices/ui-collaboration.md), [ADR 0004](../../apps/docs/content/decisions/0004-compile-time-i18n-with-fanee.md), [ADR 0011](../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md), and [ADR 0016](../../apps/docs/content/decisions/0016-design-system-tokens-and-generic-fanee-boundary.md).

## Boundaries & Invariants

- **Human-in-the-loop GUI**: Agents own component structure, state/API wiring, unit/contract tests, and static checks; humans judge visual layout and feel. Do not start dev servers or browsers unless explicitly asked.
- **API client & type-only contract**: Wrap endpoints in `src/lib/api/<module>.ts` exported from `src/lib/api/index.ts`; components call `api.<module>.<action>(...)`, never raw `fetch` or `getEdenClient()`. Import `@api-contract` via `import type` only (never depend on `@cvsa/backend`); `treaty.ts` injects locale headers and credentials.
- **Design-system-first styling**: Compose classes with `cn()` (`@lib/cn`), declare variants with `cva()` + `VariantProps`, keep control heights uniform, and use `ts-*` typography, `font-body`/`font-code`, and semantic tokens (`bg-surface`, `text-primary`, `border-border`, `bg-scrim`). Do not add new ad-hoc regex token scanners.
- **Compile-time `fanee` i18n**: Use `i18nServer.getT` in `.astro` and `getComponentT(namespace)` in SolidJS, keep `locale/` synced, and verify with root `bun run i18n:check`.

## Verification

```bash
bun run --cwd apps/web typecheck
bun run --cwd apps/web test
bun run --cwd apps/web build
bun run ci
```
