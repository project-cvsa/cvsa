---
name: backend-catalog
description: Build and maintain `apps/backend`, `packages/catalog`, `packages/authentication`, `packages/contracts`, `packages/db`, and `apps/embedding` (Elysia `/v2` handlers, Drizzle ORM on Bun SQL, outbox + Meilisearch indexing, Better Auth + CASL permissions, and type-only service contracts). Use for API endpoints, catalog domain logic, auth/invitations, outbox/search workers, or `@cvsa/db` persistence. Skip for `apps/web` UI, `apps/crawler` Bilibili/TimescaleDB pipelines, or Docker/systemd ops.
---

# Backend, Catalog, Auth & Contracts

Follow CVSA's layered backend architecture and strict contract boundaries across `apps/backend`, `packages/catalog`, `packages/authentication`, `packages/contracts`, `packages/db`, and `apps/embedding`.

Authoritative specs & ADRs:
- [API & Contracts Spec](../../../apps/docs/content/engineering/specs/api-and-contracts.md) and [Auth & Permissions Spec](../../../apps/docs/content/engineering/specs/auth-and-permissions.md)
- [Search & Embedding Reference](../../../apps/docs/content/references/search-and-embedding.md)
- [ADR 0001: Dual Database](../../../apps/docs/content/decisions/0001-dual-database-postgres-and-timescaledb.md), [ADR 0002: Layered Architecture & Eden](../../../apps/docs/content/decisions/0002-layered-architecture-contracts-and-eden.md), [ADR 0003: Auth, CASL & Invitations](../../../apps/docs/content/decisions/0003-auth-casl-and-invitation-onboarding.md), [ADR 0008: Dual Redis & BullMQ](../../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md), [ADR 0009: Drizzle ORM, Bun SQL & Bundling](../../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md), and [ADR 0011: Monorepo Boundaries & Type-Only Contracts](../../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md)

## 1. Layered `Handler -> Service -> Repository` Boundaries

- **Noun-based `/v2` routing**: Root router (`apps/backend/src/index.ts`) mounts all routes under `/v2`. Individual handlers declare relative noun paths without `/v2` or action verbs (for example, `/song/:id/details`).
- **Strict `@cvsa/contracts` validation**: Validate every request body, query, and param with Zod schemas imported from `@cvsa/contracts`. Never define inline Zod schemas in handlers, never use Elysia TypeBox (`t`), and never use `z.any()`. Keep `packages/contracts` browser-safe (`zod` only—no DB, Elysia, or server imports).
- **Zero business logic or `try-catch` in handlers**: Delegate directly to Services in `@cvsa/catalog` or `@cvsa/authentication`. Throw `AppError` (from `@cvsa/contracts`) in Services and let `apps/backend/src/errorHandler.ts` format `ErrorResponseSchema` and attach `X-Trace-ID`.
- **Per-request state isolation**: Never store per-request mutable data (auth user, trace ID, locale) on Elysia's global `.state()`—global state leaks across concurrent requests. Use request-scoped `derive`/`resolve` or per-request context.
- **CORS & trace propagation**: Keep `allowedHeaders` (`content-type`, `x-locale`, `authorization`, `accept-language`) and `exposeHeaders` (`x-trace-id`, `X-Trace-ID`) aligned across `*.projectcvsa.com`, `WEB_ORIGINS`, and `SITE_ADDRESS`.

## 2. Type-Only Service Decoupling

- **`@api-contract` (`apps/backend/src/apiContract.ts`)**: Exports `export type { App } from "./index"` only. Never let runtime code leak into this entrypoint, and never add `@cvsa/backend` as a dependency of `apps/web`.
- **`@embedding-contract` (`apps/embedding/src/apiContract.ts`)**: Keep `apps/backend` -> `apps/embedding` communication decoupled over HTTP + type-only contracts; never add runtime cross-app workspace dependencies between `apps/*`.

## 3. Drizzle ORM, Transactions & Cache Invalidation

See [TimescaleDB & Drizzle Reference](../../../apps/docs/content/references/timescaledb-and-drizzle.md) and [ADR 0009](../../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md).

- **Bun SQL `bigint: true`**: `packages/db/src/client.ts` passes `bigint: true` inside `new SQL(...)` at construction time because Bun ignores post-construction mutation. Removing it turns `int8` primary keys into strings.
- **Temporal instants**: Use `temporalInstant` / `managedInstant` (`packages/db/src/customTypes.ts`) for `timestamptz` columns instead of mixing raw `Date` objects or ISO strings.
- **Schema boundaries**: Primary DB tables live strictly in `core`, `meta`, `platform`, and `auth` (`schemaFilter: ["core", "meta", "platform", "auth"]` in `packages/db/drizzle.config.ts`). Never import `@cvsa/snapshot-db` into `apps/backend` or `packages/catalog`, and do not alter schemas or `drizzle/` migrations unless explicitly instructed.
- **Transactional writes + post-commit cache invalidation**: Combine `core.*` entity mutations, `meta.history` audit records, and `meta.outbox` events inside one DB transaction. Invalidate `RedisCatalogCache` (stored on `redis-cache` with explicit TTLs) **only after** the transaction commits so rolled-back writes never evict valid cache entries or poison readers.

## 4. Outbox & Meilisearch Invariants

See [ADR 0008](../../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md).

- **Canonical `aggregateType` matching**: Share typed `aggregateType` constants across outbox writers (`packages/catalog`) and `apps/backend/src/outbox/processor.ts` so typos or mismatched casing never silently drop search sync events.
- **Dedicated BullMQ Redis connections**: Use separate Redis connections on persistent `redis` (`noeviction`) for BullMQ `Queue` producers vs `Worker` consumers, and never set `commandTimeout` on blocking BullMQ Worker connections.
- **Idempotent Meilisearch initialization**: Keep Meilisearch index creation and settings updates (`apps/backend/src/search/`) idempotent so repeated restarts or deploys safely converge without wiping existing indices.

## 5. Auth, CASL, Invitations & Admin Proxy Hygiene

See [ADR 0003](../../../apps/docs/content/decisions/0003-auth-casl-and-invitation-onboarding.md) and [Auth & Permissions Spec](../../../apps/docs/content/engineering/specs/auth-and-permissions.md).

- **Better Auth schema & password hashing**: Preserve Better Auth column naming across `auth.*` (`user`, `account`, `session`, `verification`) with a single `role_id` referencing `meta.role` (`meta.permission` + `meta.role_permission`). Hash passwords with Argon2id via `Bun.password`.
- **Transactional signup & atomic invite redemption**: First user bootstraps `OWNER` when `auth.user` is empty; subsequent signups validate and redeem `invitation_code` atomically inside one DB transaction (`used_count < max_uses` guard + `invitation_redemption` row) to prevent concurrent over-redemption.
- **CASL field-level guards**: Enforce `assertCanUpdateFields` on `Song` updates to separate `STANDARD_SONG_FIELDS` (editable by `editor`/authenticated users) from `PRIVILEGED_SONG_FIELDS` (`publishedAt`, `type`, `originalSongId`, `language`, requiring elevated permissions).
- **Split `editor` vs `admin`/`OWNER` routes**: Keep `adminAuthMiddleware` (`OWNER`, `admin`, `editor`) distinct from strict `OWNER`/`admin`-only endpoints (such as `/v2/admin/invitations`). Never escalate `editor` into user or invitation management.
- **Structured logging, never silent error swallowing**: Log operational and DB errors through `@cvsa/logger` (`appLogger`). Never catch and swallow database errors with `console.warn`.
- **Crawler proxy safety (`crawlerAdminHandler`)**: Validate and encode path params before forwarding to `CONTROL_API_URL`, enforce explicit request timeouts, forward authenticated `x-user-id` for attribution, and map upstream transport failures cleanly to `CRAWLER_UNAVAILABLE` / `CRAWLER_REQUEST_FAILED` / `CRAWLER_RATE_LIMITED`.

## 6. Verification

Follow the `verify-and-test` skill. Write HTTP E2E tests in `apps/backend/tests/` using Eden Treaty against live test backing services (`db`, `redis`, `redis-cache`, `meili`) rather than mocking repositories.

```bash
bun run --cwd packages/db test:setup
bun run --cwd packages/contracts lint && bun run --cwd packages/contracts typecheck && bun run --cwd packages/contracts test
bun run --cwd apps/backend lint && bun run --cwd apps/backend typecheck && bun run --cwd apps/backend test && bun run --cwd apps/backend build
```
