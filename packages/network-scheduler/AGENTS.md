# Network Scheduler Instructions (`packages/network-scheduler`)

Owns the publishable (`Apache-2.0`, `tsdown`) weighted request router and failover scheduler (`src/scheduler.ts`), Axios transport adapter (`src/adapter.ts`), Redis token-bucket rate limiter (`src/rateLimiter.ts`), and test doubles (`./testing`).

Load `crawler-and-snapshot` and `verify-and-test`, and read [ADR 0007](../../apps/docs/content/decisions/0007-stateless-network-scheduler-and-redis-rate-limiting.md) and [ADR 0008](../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md).

## Boundaries & Invariants

- **Stateless scheduler invariant**: Keep `NetworkScheduler` strictly stateless across requests—never add circuit breakers, auto-offline state machines, adaptive penalties, or queue pauses. Adapter enablement changes only through explicit `reload(...)`.
- **Distributed rate limiting on `redis-cache`**: `RedisRateLimiter` executes atomic Lua token-bucket scripts (`cvsa:crawler:network-rate:*`) targeting `REDIS_CACHE_URL` (`redis-cache`), never BullMQ's `noeviction` Redis instance.
- **Publishable bundle boundary**: Keep `tsdown` outputs (`dist/index.mjs`, `dist/index.d.mts`, `dist/testing.*`) aligned with `package.json` `exports`, and keep crawler-internal modules out of this package.

## Verification

```bash
bun run --cwd packages/network-scheduler lint
bun run --cwd packages/network-scheduler typecheck
bun run --cwd packages/network-scheduler test
bun run --cwd packages/network-scheduler build
```
