# Backend, Storage, and Access Control

Use this module when reviewing HTTP APIs, PostgreSQL/TimescaleDB schemas and migrations, Meilisearch indexing, authentication, CASL authorization, or multi-environment configuration across `apps/backend`, `packages/db`, `packages/snapshot-db`, `packages/authentication`, `packages/catalog`, `packages/contracts`, `packages/env`, `packages/logger`, and `apps/deploy`. Route domain conventions directly to [backend-catalog](../../backend-catalog/SKILL.md), [deploy-and-ops](../../deploy-and-ops/SKILL.md), [TimescaleDB and Drizzle reference](../../../../apps/docs/content/references/timescaledb-and-drizzle.md), and [Architecture decisions](../../../../apps/docs/content/decisions/index.md).

## 1. Query Plans, TimescaleDB Boundaries, and Driver Safety

- **Observation targets**:
  - Unintended sequential scans (`Seq Scan`), missing or misaligned indexes on filter/sort/join columns, N+1 query loops across Elysia services or repositories, unbounded `SELECT` queries without pagination caps, and `video_snapshot` queries omitting a `captured_at >= ...` lower bound (breaking TimescaleDB chunk exclusion per `decisions/0010`).
  - Bypassing `latest_video_snapshot` with expensive live hypertable aggregations when current snapshot metrics suffice (`decisions/0010`), or violating `video_snapshot` primary key `(aid, captured_at)` / `trg_update_latest_video_snapshot` update invariants.
  - Bun `SQL` driver traps: omitting `bigint: true` at `new SQL(...)` construction time (causing `int8` song IDs and Bilibili `aid`s to degrade into strings), omitting `idleTimeout: 0` on migration/DDL scripts (`migrate.ts`, `ensure-timescale.ts`), or missing `idleTimeout` / `maxLifetime` on long-lived pools.
- **Investigation method**:
  - Run read-only `EXPLAIN (ANALYZE, BUFFERS)` against local test PostgreSQL (`cvsa_test`) or TimescaleDB (`cvsa_snapshot_test`)—or inspect `pg_stat_statements`—on hot catalog, curation, and tracking queries instead of guessing index usage from Drizzle schema definitions alone.
  - Inspect `packages/db/src/client.ts`, `packages/snapshot-db/src/client.ts`, and migration scripts to confirm driver options and pool boundaries.
- **Consequence and exclusion guardrails**:
  - Do not demand speculative composite indexes for tiny lookup tables, and do not flag minimal PostgreSQL Docker Compose `-c` flags or the absence of a committed `postgresql.conf` as a defect (`decisions/0012`). Report query-plan issues when real execution shows scans across growing tables (`core.song`, `video_snapshot`, `bilibili_video_metadata`, `video_tracking`), chunk-exclusion misses, or N+1 explosions.

## 2. Schema Evolution, Drizzle Isolation, and Fault Isolation

- **Observation targets**:
  - Dual-DB boundary violations (`decisions/0001`): catalog domain tables (`core`, `meta`, `platform`, `auth`) in `@cvsa/db` leaking into `@cvsa/snapshot-db` or vice versa, or `schemaFilter` misconfiguration allowing `drizzle-kit push` to touch `_timescaledb_*` or `extensions` schemas.
  - `pg_stat_statements` or `pg_trgm` installed in `public` instead of `extensions` (causing `drizzle-kit push` drift against `schemaFilter: ["public"]`), or missing database-level `search_path` (`"$user", public, extensions`).
  - Migration continuity hazards: manually deleting or rewriting committed `drizzle/` SQL snapshots, forgetting `ensure-timescale.ts` after schema migrations, or shipping Drizzle migrations without copying `dist/drizzle` in build scripts.
  - Meilisearch/DB divergence: catalog writes mutating PostgreSQL without consistent index updates or handling partial sync failures cleanly.
- **Investigation method**:
  - Cross-check Drizzle schema files (`src/schema/`), `drizzle.config.ts`, committed `drizzle/` migrations, `ensure-timescale.ts`, and `package.json` `build` scripts (`dist/drizzle` copy steps).
  - Trace both failure modes: (1) a single malformed payload or duplicate key in a batch write, and (2) an incomplete migration or schema mismatch at startup—checking whether the service fails loudly with clear context rather than silently corrupting state.
- **Consequence and exclusion guardrails**:
  - Skip this section for stateless utility packages. Focus on real data-loss paths, broken migrations, `schemaFilter` drift, or silent partial-write corruption.

## 3. Fail-Closed Auth, CASL Field Policies, and Trust Boundaries

- **Observation targets**:
  - Missing or inconsistent auth/CASL enforcement across sibling Elysia routes (`apps/backend`), crawler control-plane endpoints (`apps/crawler`), or webhook endpoints (`apps/deploy`).
  - Better Auth session handling, CASL ability/field-level policy gaps (`decisions/0003`), non-transactional invitation code redemption (race allowing double-redemption), or client-supplied fields bypassing Zod stripping/whitelisting into repository updates.
  - Non-constant-time secret comparison (e.g., `apps/deploy` webhook Bearer token must use `timingSafeEqual`), missing request body size bounds, unvalidated redirects/CORS origins, or raw SQL interpolation outside parameterized Drizzle queries.
- **Investigation method**:
  - Enumerate every route registration in the reviewed app and trace its auth middleware, Zod validation, CASL permission check, and error path (`AppError` -> `getErrorResponse` with `x-trace-id` / `traceId` without leaking stack traces or secrets).
  - Verify fail-closed behavior when required auth config or headers are missing, expired, or malformed.
- **Consequence and exclusion guardrails**:
  - Do not run a generic compliance checklist unrelated to CVSA's architecture. Focus on concrete trust-boundary gaps where the app's own Better Auth/CASL or webhook auth model fails open, skips a sibling route, or allows privilege escalation or race conditions.

## 4. Environment Config Parity, Secret Hygiene, and External I/O

- **Observation targets**:
  - Drift between `@cvsa/env` schemas, `.env*.example` templates, `docker-compose.yml`, `.github/workflows/ci.yml`, and runtime `process.env` reads (application code must read config through `@cvsa/env`, never ad-hoc `process.env` fallbacks).
  - Secret hygiene: unredacted credentials, tokens, cookies, or proxy URLs leaking into logs (bypassing `@cvsa/logger` sanitization), error responses, or committed files.
  - External I/O reliability: missing timeouts on outbound HTTP calls (SigNoz, Meilisearch, embedding service, webhooks), non-atomic state file writes (e.g., `apps/deploy` `.deploy.state.json` / `.deploy.candidate.json` -> `docker-compose.override.yml`), or unclosed connections on shutdown.
- **Investigation method**:
  - Diff required variable names across `packages/env/`, `.env*.example`, `docker-compose.yml`, and `.github/workflows/*.yml` (inspecting key names only—never reading real `.env` files or printing secret values).
  - Trace error and logging paths to confirm `@cvsa/logger` redaction applies and outbound calls enforce bounded timeouts.
- **Consequence and exclusion guardrails**:
  - Clearly distinguish local dev/test `.env*.example` defaults from production runtime wiring; never flag safe local defaults as production vulnerabilities unless they can activate silently in production.
