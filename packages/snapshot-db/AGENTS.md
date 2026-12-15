# Snapshot Database Instructions (`packages/snapshot-db`)

Owns the crawler's independent TimescaleDB Drizzle schema (`src/schema/` in `public`), Bun SQL client (`src/client.ts`), versioned SQL migrations (`drizzle/`), and idempotent TimescaleDB setup (`scripts/ensure-timescale.ts`, `scripts/extensions.ts`). Must never import or reuse `@cvsa/db`.

Load `crawler-and-snapshot` and `verify-and-test`, and read [ADR 0001](../../apps/docs/content/decisions/0001-dual-database-postgres-and-timescaledb.md), [ADR 0009](../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md), [ADR 0010](../../apps/docs/content/decisions/0010-timescaledb-30-day-chunks-and-latest-snapshot-table.md), and [TimescaleDB & Drizzle](../../apps/docs/content/references/timescaledb-and-drizzle.md).

## Boundaries & Invariants

- **Bun SQL lifecycle & `bigint`**: `createDatabaseClient` sets `bigint: true` inside `new SQL(...)` at construction and bounds `idleTimeout`/`maxLifetime` so TimescaleDB sessions release chunk metadata caches; migration and DDL scripts (`scripts/ensure-timescale.ts`) disable `idleTimeout` (`0`).
- **TimescaleDB DDL & latest snapshot table**: `drizzle.config.ts` sets `schemaFilter: ["public"]` so `push` never touches `_timescaledb_*` schemas. Keep `video_snapshot` 30-day chunks, 7-day compression, `extensions` schema isolation, and the `latest_video_snapshot` trigger idempotent across `scripts/ensure-timescale.ts`, `drizzle/20261030151143_timescale/migration.sql`, and `drizzle/20261106000000_latest_snapshot_and_indexes/migration.sql`.
- **Environment**: `SNAPSHOT_DATABASE_URL` resolves via `@cvsa/env` (`cvsa_snapshot_test` on port `5433` under `NODE_ENV=test`, `cvsa_snapshot` otherwise). Do not alter schemas or migrations unless explicitly instructed.

## Verification

```bash
bun run --cwd packages/snapshot-db lint
bun run --cwd packages/snapshot-db typecheck
bun run --cwd packages/snapshot-db test:setup && bun run --cwd packages/snapshot-db test
```
