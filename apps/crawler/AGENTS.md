# Crawler Instructions (`apps/crawler`)

Owns Bilibili discovery, snapshot tracking, ONNX `akari` classification (`src/ml/`), network adapter integration (`@cvsa/network-scheduler`), and the authenticated `/v2` Elysia control plane (`src/controlPlane/`).

Load `crawler-and-snapshot` and `verify-and-test`, and read [Crawler & Curation](../../apps/docs/content/engineering/specs/crawler-and-curation.md), [ADR 0007](../../apps/docs/content/decisions/0007-stateless-network-scheduler-and-redis-rate-limiting.md), [ADR 0008](../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md), [ADR 0014](../../apps/docs/content/decisions/0014-discovery-metadata-hygiene-and-search-rover-ledger.md), and [ADR 0015](../../apps/docs/content/decisions/0015-tracking-urgency-and-fixed-window-eta.md).

## Boundaries & Invariants

- **Database & scheduling**: Persist crawler state strictly through `@cvsa/snapshot-db` (never couple execution to `apps/backend`). Use `bigint` AIDs and `Temporal.Instant` for leases (`claimDueVideos`) and idempotent snapshot writes; never shallow-pre-insert into `bilibili_video_metadata`.
- **Dual Redis & BullMQ**: Use `REDIS_URL` (`noeviction`) for BullMQ queues and `REDIS_CACHE_URL` for rate-limiter/cache state. Apply BullMQ `prioritized` backpressure and never set `commandTimeout` on BullMQ Workers.
- **ML isolation & control plane**: Serialize `IsolatedAkariClassifier` calls from the parent process. Guard `/v2` control-plane routes with `CONTROL_API_TOKEN` bearer auth (mandatory in production).
- **Bundling & tests**: `build` compiles `dist/index.js`, `dist/akariWorker.js`, `dist/migrate.js`, `dist/ensure-timescale.js`, and copies `dist/drizzle/` while keeping `onnxruntime-node`, `sharp`, and `header-generator` external. Unit tests use in-memory fakes; `*.db.test.ts` require `@cvsa/snapshot-db#test:setup`.

## Verification

```bash
bun run --cwd apps/crawler lint
bun run --cwd apps/crawler typecheck
bun run --cwd apps/crawler test
bun run --cwd apps/crawler build
```
