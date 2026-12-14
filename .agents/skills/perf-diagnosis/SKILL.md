---
name: perf-diagnosis
description: Diagnose latency, throughput, memory, query-plan, queue, inference, and container-size bottlenecks across CVSA using PostgreSQL/TimescaleDB EXPLAIN (ANALYZE, BUFFERS) and pg_stat_statements, Redis profiling, SigNoz PromQL and OTel traces, crawler rate-limit budgets, ONNX timings, and Docker/bundle inspection. Use when investigating slow endpoints, DB load, Redis growth, crawler lag, inference latency, or image bloat. Skip for functional bug fixes without a performance symptom, static codebase audits (use codebase-review), or routine verification runs (use verify-and-test).
---

# Performance Diagnosis

Never tune specs, indexes, pool sizes, concurrency knobs, or Docker configs by guesswork. Establish a measured baseline first, isolate the single dominant bottleneck, and verify any proposed change with a repeatable before/after measurement. Always label measured numbers and analytical estimates separately.

## 1. Measure Before Tuning

- **Define the symptom and budget**: Record the exact workload (endpoint, query, queue, or pipeline stage), current latency quantiles (`p50`/`p95`/`p99`) or throughput rate, and host resource limits before touching code or config.
- **Account for every millisecond or byte**: Break end-to-end wall time into concrete buckets—external network wait (Bilibili/Meilisearch), queue wait (BullMQ/serialization), DB execution and I/O, ONNX/sharp CPU time, and JS serialization—so optimization targets the dominant share rather than a 2% distraction.
- **Stay read-only during diagnosis**: Inspect query plans, Redis stats, SigNoz series, and bundle outputs without mutating production data or adding speculative indexes/caches before root cause is proven.

## 2. PostgreSQL and TimescaleDB (`@cvsa/db`, `@cvsa/snapshot-db`)

Reference [TimescaleDB and Drizzle](../../../apps/docs/content/references/timescaledb-and-drizzle.md) and settled `decisions/0010` and `decisions/0012`:

- **Inspect real plans with `EXPLAIN (ANALYZE, BUFFERS)`**: Run against representative parameters and table volumes (never infer index usage from Drizzle schema definitions alone). Check `Buffers: shared hit/read/dirtied`, row-estimate drift, sort spills to disk, and whether queries read `latest_video_snapshot` instead of aggregating raw `video_snapshot` history unnecessarily.
- **Rank hot queries with `pg_stat_statements`**: Both `db` and `snapshot-db` preload `pg_stat_statements` (in `extensions` schema on `cvsa_snapshot`, exposed via `search_path`). Rank by `total_exec_time`, `mean_exec_time`, `calls`, and `shared_blks_read` before optimizing individual queries.
- **Verify TimescaleDB chunk exclusion (`decisions/0010`)**: Confirm `video_snapshot` queries include a `captured_at >= ...` lower bound so the planner prunes 30-day chunks and avoids decompressing historical compressed chunks (`compress_segmentby = 'aid'`, `compress_orderby = 'captured_at DESC'`). Check `timescaledb_information.chunks` and `chunk_compression_stats('video_snapshot')` when disk or scan latency spikes.
- **Check HOT updates and bloat**: On frequently updated tables (`video_tracking`, `latest_video_snapshot`, `bilibili_video_metadata`), inspect `pg_stat_user_tables` (`n_tup_upd`, `n_tup_hot_upd`, `n_dead_tup`, `last_autovacuum`) to spot non-HOT index-update churn or dead-tuple bloat.
- **Respect minimal Compose tuning (`decisions/0012`)**: Keep any measured PostgreSQL parameter adjustments minimal via Docker Compose `-c` flags (preserving `listen_addresses=*` and `shared_preload_libraries=...`)—do not commit a static `postgresql.conf`.

## 3. Redis and BullMQ (`redis` vs. `redis-cache`)

Reference `decisions/0008`:

- **Profile both Redis instances separately**: `redis` holds durable BullMQ queues and `redis-cache` holds ephemeral caches, WBI credentials, and `@cvsa/network-scheduler` rate-limit keys. Use read-only `INFO memory`, `INFO stats`, `INFO commandstats`, `SLOWLOG GET`, and sampled key-prefix scans (`--bigkeys` / `MEMORY USAGE`) to separate queue backlog growth from cache churn.
- **Audit BullMQ queue states accurately**: Inspect `waiting`, `prioritized`, `active`, `delayed`, and `failed` counts together (`decisions/0008`—prioritized jobs live in `prioritized`, not `waiting`). Measure the memory footprint of `removeOnComplete` retention against admin UI recent-job needs before trimming it.
- **Check Lua rate-limiter and connection behavior**: Measure `EVALSHA` (`acquireBudgets`) call frequency and latency on `redis-cache`. Never add `commandTimeout` to BullMQ `Worker` blocking connections (`BZPOPMIN`/`BRPOPLPUSH`) as a "latency fix" (`decisions/0008`).

## 4. SigNoz PromQL and OpenTelemetry Traces

Reference [Observability and SigNoz](../../../apps/docs/content/references/observability-and-signoz.md) and `decisions/0013`:

- **Query SigNoz `/api/v1/query_range` with concrete windows**: Use the exported OTel metrics (`cvsa_crawler_events`, `cvsa_crawler_jobs_results`, `cvsa_crawler_queue_jobs`, `cvsa_crawler_tracking_overdue`, and `cvsa_crawler_duration_ms_bucket` across `trackingExecution`, `httpAttempt`, and `modelProcess`) with matched `step` sizes to compare `p50`/`p95`/`p99` latency against queue depth and overdue counts.
- **Trace individual slow operations via `x-trace-id`**: Follow OTel spans from `@cvsa/observability` (`@elysiajs/opentelemetry`, `traceTask`) and correlated `@cvsa/logger` entries (`trace_id`, `span_id`, `jobId`, `aid`) to separate network wait, DB round-trips, and CPU work instead of guessing from aggregate averages.
- **Do not build DIY TSDB tables (`decisions/0013`)**: Keep high-resolution latency histograms and series in OTel/SigNoz rather than duplicating custom rollup tables in PostgreSQL.

## 5. Crawler Throughput vs. Bilibili Rate Limits and ONNX Latency

Reference [Bilibili API reference](../../../apps/docs/content/references/bilibili-api.md), `decisions/0007`, and `decisions/0014`:

- **Distinguish upstream rate ceilings from internal stalls**: Check whether crawler throughput is capped by `@cvsa/network-scheduler` token buckets (`RATE_LIMITED` / `local_capacity`), Bilibili anti-bot throttling (`HTTP_429`, HTTP `412`, `-352`, `-412`, `-509`, `-799` -> `RetryLaterError`), or internal worker/DB contention. Never increase worker concurrency past configured per-adapter rate budgets—that only turns waiting into `RetryLaterError` churn.
- **Measure batch efficiency**: Verify `SnapshotService` packs near Bilibili's 30-`aid` cap per `/medialist/gateway/base/resource/infos` call and `DiscoveryCandidateEvaluator` short-circuits rejected/tracked videos before calling `/x/web-interface/wbi/view/detail`.
- **Profile ONNX inference (`apps/crawler` and `apps/embedding`)**: Separate `sharp` image decoding/resizing time, worker IPC/parent serialization wait (`IsolatedAkariClassifier` in `decisions/0014`), and ONNX Runtime session inference time (`modelProcess`), alongside worker RSS growth over sustained batches. Do not bypass parent serialization in `IsolatedAkariClassifier` without proving RSS and CPU contention stay bounded under concurrent load.

## 6. Bundle, Web SSR, and Docker Layer Sizing

Reference [CI/CD and Deployment](../../../apps/docs/content/references/ci-cd-and-deployment.md):

- **Inspect real build artifacts**: Measure `dist/` sizes from `bun build` (`apps/backend`, `apps/crawler`, `apps/embedding`, `apps/web`), Astro client island hydration bundles (`apps/web/dist/client/`), and `docker image history` per stage in `Dockerfile`.
- **Keep native externals and runtime layers lean**: Confirm `--external` native packages (`onnxruntime-node`, `sharp`, `header-generator`, `opencc`) are installed cleanly in their owning runtime stage without leaking dev dependencies, build caches, or `apps/backend` source files into `web` runtime layers.
- **Check Turborepo cache invalidation**: Inspect `turbo.json` `inputs` and `outputs` when CI or local builds unexpectedly miss cache.
