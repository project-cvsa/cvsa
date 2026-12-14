---
name: crawler-and-snapshot
description: Build and maintain `apps/crawler`, `packages/snapshot-db`, `packages/network-scheduler`, and `packages/observability` (Bilibili discovery, curation, ONNX akari classification, TimescaleDB snapshot tracking, milestones, BullMQ workers, and OTel/SigNoz metrics). Use for crawler pipelines, network scheduling, snapshot schema/queries, or crawler observability. Skip for `apps/backend` catalog APIs, `apps/web` UI, or Docker/systemd ops.
---

# Crawler, Snapshot DB, Network Scheduler & Observability

This domain carries hard-won production invariants on a 150M+ row TimescaleDB hypertable and rate-limited Bilibili endpoints. Treat every invariant below as settled unless explicitly superseded by a new ADR.

Authoritative specs & ADRs:
- [Crawler & Curation Spec](../../../apps/docs/content/engineering/specs/crawler-and-curation.md), [Bilibili API Reference](../../../apps/docs/content/references/bilibili-api.md), [TimescaleDB & Drizzle Reference](../../../apps/docs/content/references/timescaledb-and-drizzle.md), [Observability & SigNoz Reference](../../../apps/docs/content/references/observability-and-signoz.md)
- [ADR 0001: Dual Database](../../../apps/docs/content/decisions/0001-dual-database-postgres-and-timescaledb.md), [ADR 0005: Dual-Layer Annotation & Curation](../../../apps/docs/content/decisions/0005-dual-layer-annotation-curation.md), [ADR 0006: Runtime Discovery Feature Flags](../../../apps/docs/content/decisions/0006-runtime-discovery-feature-flags.md)
- [ADR 0007: Stateless Network Scheduler](../../../apps/docs/content/decisions/0007-stateless-network-scheduler-and-redis-rate-limiting.md), [ADR 0008: Dual Redis & BullMQ](../../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md), [ADR 0009: Drizzle & Bun SQL](../../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md), [ADR 0010: TimescaleDB 30-Day Chunks](../../../apps/docs/content/decisions/0010-timescaledb-30-day-chunks-and-latest-snapshot-table.md), [ADR 0013: OTel & SigNoz](../../../apps/docs/content/decisions/0013-otel-signoz-promql-observability.md), [ADR 0014: Discovery Hygiene & SearchRover](../../../apps/docs/content/decisions/0014-discovery-metadata-hygiene-and-search-rover-ledger.md), [ADR 0015: Tracking Urgency & Fixed-Window ETA](../../../apps/docs/content/decisions/0015-tracking-urgency-and-fixed-window-eta.md), plus [Product ADR 0001: Manual Snapshot & Remove Semantics](../../../apps/docs/content/products/decisions/0001-manual-snapshot-and-remove-tracking-semantics.md) and [Product ADR 0002: Crawler Panel UX, Metrics & URL State](../../../apps/docs/content/products/decisions/0002-crawler-panel-ux-metrics-and-url-state.md)

## 1. Database Isolation & Control Plane Security (`decisions/0001`)

- **Strict `@cvsa/snapshot-db` boundary**: Persist all tracking, snapshots, discovery samples, annotations, milestones, and metadata strictly through `@cvsa/snapshot-db`. Never import `@cvsa/db` or couple crawler execution directly to `apps/backend`.
- **Control plane auth**: Mount control plane routes under `/v2` (`apps/crawler/src/controlPlane/index.ts`) guarded by `Authorization: Bearer <CONTROL_API_TOKEN>`. Production startup must fail if `CONTROL_API_TOKEN` is unset.

## 2. Stateless `@cvsa/network-scheduler` (`decisions/0007`) — DO NOT REGRESS

- **Keep egress scheduling stateless**: **NEVER** reintroduce circuit breakers, automatic adapter offline states, `queue.pause()`, or stateful cooldown state machines.
- **Why**: Proxy egress routes over rotating `/48` and `/64` IPv6 pools—tripping a circuit breaker or pausing queues on transient upstream errors starves healthy throughput unnecessarily.
- **Required mechanism**: Use weighted selection + per-call failover across candidate adapters + distributed `RedisRateLimiter` (stored in `redis-cache`, **never** replaced with an in-memory token bucket) + BullMQ task-level delayed backoff (`RetryLaterError`).

## 3. Bilibili Anti-Bot, Sessions & Request Hygiene (`decisions/0007`, `0014`)

- **Per-request browser fingerprints**: Generate desktop headers per request via `header-generator` (`apps/crawler/src/crawler/bilibili/browserHeaders.ts`). Never revert to 3 hardcoded header templates or a fixed-cycle User-Agent list.
- **Automated `BilibiliSession`**: Bootstrap `buvid3`/`buvid4`, `b_nut`, `bili_ticket`, and WBI keys (`nav.img`/`nav.sub`) automatically with periodic refresh + UTC+8 (CST) midnight expiry and single-flight coalescing so concurrent callers share one refresh.
- **WBI filename stem extraction**: Extract 32-char WBI keys cleanly from the filename stem of `img_url`/`sub_url` before applying `MIXIN_KEY_ENCODE_TABLE`.
- **Mandatory timeouts & live parameter checks**: Enforce explicit HTTP timeouts (`8000ms` default `requestTimeoutMs`) and task deadlines (`taskTimeoutMs`) on every outbound call. Live-test any new or modified Bilibili endpoint parameters against real Bilibili responses before shipping.

## 4. BullMQ Queue & Worker Invariants (`decisions/0008`)

- **Include `prioritized` in backpressure counts**: Queue depth/cap checks must count `prioritized` jobs alongside `waiting`/`active`/`delayed`, or prioritized snapshot/milestone work will bypass backpressure and flood Redis.
- **No `commandTimeout` on Worker connections**: Never configure `commandTimeout` on BullMQ `Worker` ioredis connections—blocking `bzpopmin` calls will time out and thrash workers.
- **Preserve completed jobs for Tasks UI**: Do **not** enable `removeOnComplete: true` while the admin Tasks UI reads completed jobs from Redis (use bounded count/age retention instead).
- **Ordered startup**: Never start BullMQ workers before runtime configuration, network scheduler, `BilibiliSession`, and database clients finish initialization.

## 5. Discovery, Curation & ML Classification (`decisions/0005`, `0006`, `0014`)

- **Evaluate before persisting metadata**: Never pre-insert shallow search-result metadata (`SearchVideo`) into `bilibili_video_metadata` before running `DiscoveryCandidateEvaluator` with full `/x/web-interface/wbi/view/detail` data.
- **Keep rejected videos isolated from active tracking**: Rejected candidates must not pollute active tracking or appear accepted (`filterDecision = "rejected"`); retain rejected training samples in `discovery_sample` separately for model retraining.
- **First-write-wins `origin`**: Preserve the initial `discoveryContext.origin` on first write so later rediscoveries do not overwrite provenance.
- **Dual-layer annotation & curation (`decisions/0005`)**: Separate append-only multi-reviewer `video_annotation` (attributed via forwarded `x-user-id`) from authoritative `video_curation` (`accepted` -> `human_label = 1` + auto-track `new`; `rejected` -> `human_label = 0` + untrack).
- **Runtime feature flags (`decisions/0006`)**: Control `relatedDiscoveryEnabled`, `searchRoverEnabled`, `hotSamplingEnabled`, `autoMetadataRefreshEnabled`, concurrency, and timeouts via `CrawlerExecutionConfigSchema` hot-reloaded by `NetworkRuntimeConfigManager` rather than hardcoded env flags.
- **SearchRover ledger**: Track 10-minute `discovery_search_window` slices with 50-page `pubdate`-descending pagination and an explicit `failed` flag—**never** mark a failed window as explored.
- **`IsolatedAkariClassifier` serialization**: Keep parent-process single-flight serialization (`this.tail`) around IPC calls to the `akariWorker` child process so concurrent inferences never interleave responses or crash ONNX sessions.

## 6. Tracking & Milestones (`decisions/0015`, `products/decisions/0001`, `0002`)

- **Retain jobs & retry partial batches**: On partial batch failure during snapshot capture, retain the BullMQ job context and retry only failed items rather than dropping the batch or reprocessing succeeded videos blindly.
- **Priority preemption**: Preempt regular polling with high-priority scheduling when a video enters an urgent milestone window.
- **Fixed time-window ETA lookbacks**: Compute velocity and milestone ETAs over fixed time windows (`3m`, `20m`, `1h`, `3h`, `6h`, `72h`) instead of last-N snapshot rows—Bilibili's ~75-second view-count cache plateau makes row-count lookbacks noisy and inaccurate.
- **Durable milestone records & manual triggers**: Persist achieved milestones in `video_milestone`. Manual snapshot triggers auto-initialize tracking with `force = true` and `priority: 1`.
- **Sample deletion semantics**: `DELETE` on a discovery sample requires an existing `discovery_sample` row and must return `404` when absent.

## 7. TimescaleDB & Postgres Invariants (`decisions/0009`, `0010`)

- **Hypertable chunk & compression policy**: Maintain `chunk_time_interval => INTERVAL '30 days'` with a 7-day compression policy (`add_compression_policy('video_snapshot', INTERVAL '7 days')`)—do **not** shrink `chunk_time_interval` back to 7 days. Never add a retention policy that drops historical snapshots.
- **Preserve HOT updates via `latest_video_snapshot`**: Keep latest view/stat lookups in the trigger-maintained `latest_video_snapshot` table (`trg_update_latest_video_snapshot`) instead of updating high-churn columns on `video_tracking` (which breaks PostgreSQL HOT updates and bloats indexes).
- **Mandatory time lower bounds**: Every hypertable `LIMIT 1` or `LATERAL` query on `video_snapshot` MUST include a `captured_at >= ...` lower bound so TimescaleDB chunk exclusion avoids scanning 150M+ historical rows.
- **Bun SQL & schema boundaries**: Pass `bigint: true` inside `new SQL(...)`, bound `idleTimeout`/`maxLifetime` on runtime pools, keep `schemaFilter: ["public"]` in `packages/snapshot-db/drizzle.config.ts`, and isolate `pg_trgm`/`pg_stat_statements` in the `extensions` schema (`scripts/extensions.ts`).
- **Safe DDL at scale**: Use migration-first DDL with `idleTimeout: 0` for operations exceeding 60s (such as GIN `trgm` index creation). Never run unbounded single-transaction full-table rewrites on the 150M-row `video_snapshot` hypertable.

## 8. Observability (`decisions/0013`)

- **Standard OTel + SigNoz only**: Export traces, metrics, and logs via `@cvsa/observability` (`OTLP/HTTP`) and query time series via SigNoz PromQL `/api/v1/query_range`. Do **not** build DIY Node.js TSDBs, 5-second in-memory ring buffers, or fake distributed `instanceId`/heartbeat tables.
- **Separate business vs. network failures**: Bilibili video-level errors (`-404`, `-403`, `62002`, `62004`, `62012`) are `APPLICATION_ERROR`, **never** network failures—they must not inflate network failure metrics or trigger adapter failover.

## 9. Verification & Bundling

- **Offline vs. DB tests**: Standard unit tests in `apps/crawler/tests/` run offline against `InMemoryDiscoveryRepository` / `InMemoryTrackingRepository`. Integration tests (`*.db.test.ts`) require `cvsa_snapshot_test` on port `5433` provisioned by `packages/snapshot-db`.
- **Native externals**: `apps/crawler` build must keep `onnxruntime-node`, `sharp`, and `header-generator` external while bundling `dist/index.js`, `dist/akariWorker.js`, `dist/migrate.js`, `dist/ensure-timescale.js`, and `dist/drizzle/`.

```bash
bun run --cwd packages/snapshot-db test:setup && bun run --cwd packages/snapshot-db test
bun run --cwd apps/crawler lint && bun run --cwd apps/crawler typecheck && bun run --cwd apps/crawler test && bun run --cwd apps/crawler build
```
