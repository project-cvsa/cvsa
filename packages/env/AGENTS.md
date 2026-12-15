# Environment Instructions (`packages/env`)

Owns Zod-validated runtime configuration (`env` and `crawlerEnv` in `src/index.ts` via `@t3-oss/env-core`) and the idempotent PostgreSQL bootstrap helper (`ensureDatabase` in `src/database.ts`).

Load `verify-and-test`, and read [ADR 0008](../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md) and [ADR 0009](../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md).

## Boundaries & Invariants

- **Dual-Redis fallback**: Both `env` and `crawlerEnv` resolve `REDIS_CACHE_URL` with fallback to `REDIS_URL` (and then `redis://127.0.0.1:6379`) so cache and rate-limiter traffic isolates onto `redis-cache` when configured without breaking local defaults.
- **Test-safe DB defaults**: `DATABASE_URL` and `SNAPSHOT_DATABASE_URL` default to `*_test` databases under `NODE_ENV=test` while honoring explicit overrides; preserve `emptyStringAsUndefined: true`.
- **Secrets & exports**: Never log resolved secrets or read non-example `.env*` files. Keep `package.json` `exports` (`.` and `./database`) synced with `src/index.ts` and `src/database.ts`.

## Verification

```bash
bun run --cwd packages/env typecheck
bun run ci
```
