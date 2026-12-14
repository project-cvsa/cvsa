---
name: verify-and-test
description: Run Biome CI, fanee i18n checks, strict TypeScript typechecks, tests, and builds across all CVSA workspaces, write high-signal behavioral tests, verify real CLI/Astro/DB/protocol behavior end to end, perform a pre-completion self-diff review, and sync affected documentation. Activate when verifying code changes, adding or fixing tests, resolving lint/type errors, or preparing commits. Skip for read-only discussions or audits with no file edits.
---

# Verification and Testing

Follow these repository-wide standards across every CVSA app and package before concluding any change.

## 1. Discover and Run Checks Across All Active Workspaces

Do not guess check commands from memory. Inspect each touched workspace's `AGENTS.md` and `package.json`, then run formatting, linting, strict typechecking, tests, and builds until every command exits with code `0`.

- **`BIOME_CONFIG_PATH` hygiene**: If `BIOME_CONFIG_PATH` is set in the shell environment, always prefix Biome and `bun run ci` commands with `env -u BIOME_CONFIG_PATH` so the repository's `biome.json` is used.
- **Keep check rules intact**: Never bypass checks by adding `any`, `as SomeType`, `@ts-ignore`/`@ts-expect-error`, `z.any()`, Elysia TypeBox (`t`), weakening Biome or `tsconfig` rules, or reporting a partial filtered run as a full pass.
- **Database provisioning**: When Docker Compose backing services (`db`, `snapshot-db`, `redis`, `redis-cache`, `meili`) are running, provision test databases with `bun run setup` (or `bun run setup:ci` in CI), which runs `@cvsa/db#test:setup` and `@cvsa/snapshot-db#test:setup`.

### Monorepo Root (Pre-PR and Cross-Workspace Changes)

```bash
env -u BIOME_CONFIG_PATH bun run ci
bun run typecheck
bun run test
```

`bun run ci` runs `bunx --bun biome ci . && bun run --bun fanee check --unused`. Apply mechanical formatting with `env -u BIOME_CONFIG_PATH bunx --bun biome check --write <paths>` (or `env -u BIOME_CONFIG_PATH bun run format`). Also run `bunx --bun turbo build` and `docker compose config --quiet` when touching entrypoints, shared packages, `Dockerfile`, or `docker-compose.yml`.

### Per-Workspace Verification Matrix

| Workspace | Local commands | Backing service / extra notes |
| :--- | :--- | :--- |
| `apps/backend` | `lint`, `typecheck`, `test`, `build` | E2E tests need `db`, `redis`, `meili` + `bun run --cwd packages/db test:setup`; run `build` when touching entrypoints or migrations |
| `apps/crawler` | `lint`, `typecheck`, `test`, `build` | Offline `*.test.ts` run without DB; `*.db.test.ts` need `snapshot-db` + `bun run --cwd packages/snapshot-db test:setup` |
| `apps/embedding` | `test`, `build` + root `bun run ci` | Verify `bunx --bun tsc --noEmit` in `apps/embedding` if editing TS types; verify `--external onnxruntime-node --external sharp` on build changes |
| `apps/web` | `typecheck`, `test` (Vitest), `build` + root `bun run ci` | `bun run ci` enforces `fanee check --unused`; never start dev servers or browsers unless explicitly asked |
| `apps/docs` | `types:check`, `build` + root `bun run ci` | Run `build` whenever adding/deleting pages, changing routes/`meta.json`, or editing `apps/docs/` site code |
| `apps/deploy` | `typecheck`, `test` + root `bun run ci` | Verify `src/plan.ts` cascade tests and `docker compose config --quiet` when changing deploy/compose logic |
| `packages/contracts`, `packages/catalog`, `packages/authentication`, `packages/logger` | `lint`, `typecheck`, `test` | Cross-check downstream consumers (`apps/backend`, `apps/crawler`, `apps/web`) via root `typecheck` |
| `packages/network-scheduler` | `build`, `lint`, `typecheck`, `test` | `build` (`tsdown`) runs before downstream workspace typechecks/tests via `turbo.json` `^build` |
| `packages/observability` | `typecheck`, `test` | Plus root `bun run ci` for Biome formatting/lint |
| `packages/env` | `typecheck` + root `bun run ci` | Diff required keys against `.env*.example` and `docker-compose.yml` (key names only, never real `.env` secrets) |
| `packages/db` | `lint`, `typecheck`, `test:setup` | Verify `drizzle-kit` schema/migrations against `db` container when schema changes are explicitly requested |
| `packages/snapshot-db` | `lint`, `typecheck`, `test`, `test:setup` | Tests require `snapshot-db` TimescaleDB container (`cvsa_snapshot_test`) and `ensure-timescale.ts` |

Invoke package scripts via `bun run --cwd <dir> <script>`.

## 2. Write High-Signal Behavioral Tests

Follow [Testing standards](../../../apps/docs/content/engineering/practices/testing.md). Every test must protect a real observable guarantee rather than inflate coverage counts.

### Patterns to Reject

- **Mock theater**: Mocking the module under test or internal collaborators just to assert argument forwarding or exact internal call counts so broken real logic still passes.
- **Trivial smoke and compiler-redundant tests**: Calling functions only to assert they do not throw, testing getters/defaults, or writing placeholder assertions (`expect(res).toBeDefined()`) for guarantees already enforced by TypeScript or Zod.
- **Ad-hoc regex gatekeeper tests**: Scanning source files with regexes in tests to enforce code style, imports, or architecture rules instead of testing real runtime behavior or using Biome/TypeScript checks.
- **Over-testing and private-detail coupling**: Duplicating nearly identical assertions for minor edge variations, asserting private helpers, internal state shapes, or exact log strings that break on harmless refactors.
- **Flaky or leaky suites**: Real-time `sleep` waits, ambient network/DNS calls, or shared mutable DB/Redis state causing order-dependent failures.

### Test Design Checklist

1. **Name the guarantee first**: Identify the observable contract, state transition, or invariant (`claimDueVideos` CAS leasing, `Temporal.Instant` boundary math, `AppError` status/code mapping, CASL field filtering, WBI `signWbiQuery` output, `ApiResult` error + `traceId` extraction, `plan.ts` cascade computation).
2. **Use minimal real inputs**: Drive the real public entry point (Eden Treaty route, Service, Repository SQL, `api.<module>` wrapper, or pure domain function) with the smallest valid fixture.
3. **Fake only genuine external boundaries**: Double Bilibili HTTP adapters, clocks, BullMQ queues, or repository interfaces in fast offline unit tests (`InMemoryDiscoveryRepository`, `InMemoryTrackingRepository`), never live external APIs or `.invalid` DNS timeouts.
4. **Keep unit and DB suites cleanly separated**:
   - `apps/backend`: Eden Treaty contract/E2E tests against `cvsa_test`, Redis, and Meilisearch.
   - `apps/crawler` & `packages/snapshot-db`: Fast offline `*.test.ts` with in-memory fakes; `*.db.test.ts` and `packages/snapshot-db/tests/` for real Drizzle SQL, TimescaleDB hypertables, compression/trigger invariants against `cvsa_snapshot_test`.
   - `apps/web`: Vitest unit, token (`design-tokens.test.ts`), API contract (`apiContract.test.ts`), and component interaction tests.
5. **Delete or update stale tests** whenever contracts or schemas change, and run the 3-question check after writing each test: (1) If the protected behavior breaks subtly, does it fail clearly? (2) If internals are refactored without changing behavior, does it keep passing? (3) Does the test name describe the protected behavior?

## 3. End-to-End Reality Checks and Pre-Completion Self-Diff Review

Passing unit tests and linters alone does not prove end-to-end correctness:

- **Real CLI and operational scripts**: Run touched scripts (`apps/deploy/src/plan.ts`, `docker compose config --quiet`, migration/seed scripts against test DBs) with realistic inputs and verify exit codes and diagnostics.
- **Real Astro/Vite/SolidJS builds**: Run `bun run --cwd apps/web build` alongside `typecheck`, `test`, and `bun run ci` (`fanee check --unused`). Follow [UI Collaboration](../../../apps/docs/content/engineering/practices/ui-collaboration.md)—never launch local dev servers or browsers to self-approve UI unless explicitly requested by the user.
- **Real DB migrations and TimescaleDB invariants**: When migrations or `ensure-timescale.ts` change (only if explicitly requested), test against a real test container via `test:setup` / `migrate:deploy` and verify `extensions` schema isolation, `search_path`, hypertable config, and triggers.
- **Real Bilibili protocol and param verification**: When changing Bilibili request paths, query params, WBI signing, headers, or error-code classification, cross-check exact field names, types, and codes against [Bilibili API reference](../../../apps/docs/content/references/bilibili-api.md) and real captured fixtures rather than guessing response shapes.
- **Mandatory pre-completion self-diff review**: Before reporting done, review your full diff to catch unintended allowlists, silent fallbacks, dropped inputs, hardcoded magic thresholds, or unrequested defaults, colors, or UI controls—remove them or surface them explicitly to the user even when tests pass.
  - *Coordinator boundary*: In an isolated workspace, the worker runs `jj --no-pager diff --git`; on a shared workspace where the coordinator owns `jj`, the worker reviews its own changed files directly while the coordinator dispatches any read-only diff-review subagent and never dumps raw diffs into the coordinator thread.

## 4. Pre-Completion Documentation Sync Check

Before concluding any task, inspect changed files (via `jj --no-pager diff --stat` in a coordinator or isolated workspace, or the worker's own edited file list on a shared workspace):

1. Check whether the change altered external behavior, `@cvsa/contracts` or HTTP contracts, CLI/package scripts, workspace layout, `Dockerfile`/`deploy` rules, or uncovered a lasting operational constraint.
2. If yes, follow [docs-authoring](../docs-authoring/SKILL.md) to update affected pages under `apps/docs/content/` in place—always deleting `reviewed: true` whenever modifying a marked page, and asking maintainers first before altering settled specs, plans, or `decisions/` / `products/decisions/`.
3. If any file under `apps/docs/` changed, finish with:

```bash
bun run --cwd apps/docs types:check
bun run --cwd apps/docs build
env -u BIOME_CONFIG_PATH bun run ci
```
