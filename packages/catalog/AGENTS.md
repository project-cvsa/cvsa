# Catalog Instructions (`packages/catalog`)

Owns catalog domain Readers, Writers, and CASL policies for `song`, `artist`, `singer`, `artistRole`, and `engine` (`src/`), Redis read-through caching (`src/cache/`), transactional outbox publishing (`src/outbox/`), and the wired service container (`src/container.ts`).

Load `backend-catalog` and `verify-and-test`, and read [Architecture](../../apps/docs/content/engineering/architecture.md), [ADR 0002](../../apps/docs/content/decisions/0002-layered-architecture-contracts-and-eden.md), and [ADR 0008](../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md).

## Boundaries & Invariants

- **Transactional mutations, history & outbox**: Run catalog writes inside `db.transaction(...)`, authorize via `@cvsa/authentication` policies, and record `meta.history` plus `meta.outbox` (`recordOutboxEvent`) atomically in the same transaction.
- **Isolated cache with safe degradation**: `RedisCatalogCache` connects to `REDIS_CACHE_URL` (falling back to `REDIS_URL`) on `redis-cache`, enforces positive TTLs (default 86,400 s), invalidates keys after commit, and absorbs cache I/O errors so cache outages never fail writes.
- **Error & export contracts**: Throw `AppError` from Writers and policies; keep `package.json` subpath `exports` (`./song`, `./cache`, `./outbox`, `./container`) aligned with `src/index.ts`.

## Verification

```bash
bun run --cwd packages/catalog lint
bun run --cwd packages/catalog typecheck
bun run --cwd packages/catalog test
```
