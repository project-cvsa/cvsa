# Crawler, Network Scheduling, and Ingestion

Use this module when reviewing `apps/crawler`, `packages/network-scheduler`, `packages/snapshot-db`, `apps/embedding`, Bilibili API integration, BullMQ/Redis scheduling, ONNX inference, or telemetry pipelines. Route domain implementation contracts to [crawler-and-snapshot](../../crawler-and-snapshot/SKILL.md), [Bilibili API reference](../../../../apps/docs/content/references/bilibili-api.md), [Observability and SigNoz reference](../../../../apps/docs/content/references/observability-and-signoz.md), [TimescaleDB and Drizzle reference](../../../../apps/docs/content/references/timescaledb-and-drizzle.md), and [Architecture decisions](../../../../apps/docs/content/decisions/index.md).

## 1. Stateless Network Scheduling and Bilibili Error Semantics

- **Observation targets**:
  - Adherence to `decisions/0007` (stateless `@cvsa/network-scheduler` backed by Redis Lua token buckets `acquireBudgets` and weighted adapter selection): verify purpose-based bindings (`bilibili:tracking`, `bilibili:search`, `bilibili:details`, `bilibili:credentials`, `bilibili:diagnostic`), replay-safe failover only on `RETRYABLE_NETWORK_ERROR_CODES` (`NETWORK_FAILURE`, `REQUEST_TIMEOUT`, `HTTP_5XX`) for `GET`/`HEAD` or explicit `replaySafe: true`, and `NO_AVAILABLE_ADAPTER` handling.
  - Strict separation between transport/risk-control rate limits and item-level business failures:
    - HTTP 412 / 429 and Bilibili codes `-352`, `-412`, `-509`, `-799` must classify as `HTTP_429` / `APPLICATION_RATE_LIMIT` and surface `RetryLaterError` (re-enqueuing with backoff without consuming failure attempts).
    - Unknown or item-level non-zero Bilibili codes (`APPLICATION_ERROR`) must NOT trigger same-call failover across healthy adapters or penalize adapter capacity.
    - Terminal video failures (`-404`, `62004` -> `deleted`; `-403`, `62002`, `62012` -> `private`) must transition `bilibili_video_metadata.video_status` and move `video_tracking` to low-frequency `archive` checks instead of hot retries.
  - WBI signing and credential lifecycle (`BilibiliSession`, `signWbiQuery`): `buvid3`/`buvid4` -> `b_nut` -> `GenWebTicket` handshake, credential expiry clamped to the earlier of `refreshIntervalMs` and next UTC+8 midnight, `!'()*` query filtering, header/Client-Hints consistency (`browserHeaders.ts`), and single-replay `recover()` without infinite refresh loops.
  - Search-vs-detail data gap: `SearchRover` summaries contain HTML `<em class="keyword">` markup, string tags, `"MM:SS"` duration, and missing `cid`/`pages`/`staff`/`ctime`; candidates must pass through `getVideoDetails` (`/x/web-interface/wbi/view/detail`) before rule evaluation, classification, or metadata persistence, while honoring known-rejection short-circuiting (`humanLabel === 0`, `curation.status === "rejected"`, `filterDecision === "rejected"`, or already tracked).
- **Investigation method**:
  - Trace one request per Bilibili purpose from caller (`SnapshotService`, `SearchRover`, `DiscoveryCandidateEvaluator`) through `BilibiliClient`, `NetworkRuntimeConfigManager`, and `NetworkScheduler` down to `RedisRateLimiter` and `bilibiliClassifier.ts`.
  - Check error propagation paths when Bilibili returns HTTP 200 with non-zero JSON `code`, HTTP 412, HTTP 429 with `Retry-After`, or network timeout.
- **Consequence and exclusion guardrails**:
  - **Respect `decisions/0007`**: Do **not** flag the absence of stateful circuit breakers, automatic adapter offlining, adaptive rate throttling, or automatic global queue pausing as code bugs. Only report them under *Decisions whose revisit conditions are met* if concrete evidence shows the stateless model's revisit criteria have been triggered.

## 2. Dual-Redis Separation and BullMQ Queue Correctness

- **Observation targets**:
  - Strict adherence to `decisions/0008` (dual-Redis isolation): BullMQ queues/workers use the durable queue Redis instance (`redis`), while ephemeral caches, WBI credential bundles (`cvsa:bilibili:credential-bundle:v3`), and `@cvsa/network-scheduler` rate-limit keys use `redis-cache` so cache eviction (`allkeys-lru` / volatile policies) never drops BullMQ job state.
  - **No `commandTimeout` on BullMQ `Worker` connections**: Blocking Redis commands (`BZPOPMIN`, `BRPOPLPUSH`) stall or throw spurious timeouts when `commandTimeout` is configured on worker connections (`decisions/0008`). Verify `maxRetriesPerRequest: null` and absence of `commandTimeout` on worker clients while keeping reasonable timeouts on non-blocking cache/producer clients.
  - **BullMQ `prioritized` state and `removeOnComplete` retention (`decisions/0008`)**: Prioritized jobs live in BullMQ's `prioritized` state rather than `waiting`; queue depth metrics, control-plane UI summaries, and health checks must account for `prioritized` alongside `waiting`. Keep `removeOnComplete` retention bounded yet non-zero where admin UI recent-job inspection depends on it.
  - Compare-and-set leasing (`claimDueVideos`), idempotent job keys, `RetryLaterError` delayed rescheduling, and runtime discovery feature flags (`decisions/0006`) toggling discovery/scheduling without restarting workers or stranding leases.
- **Investigation method**:
  - Inspect `apps/crawler/src/container.ts`, queue/worker factories, Redis client options, `dispatcher`, `scheduler`, and `stats` collectors to verify connection separation, BullMQ options, and lease SQL transitions.
- **Consequence and exclusion guardrails**:
  - Do not recommend collapsing `redis` and `redis-cache` into one instance, stripping `removeOnComplete` history needed by the admin UI, or adding `commandTimeout` to BullMQ Worker connections—all three are explicit settled constraints in `decisions/0008`.

## 3. Metadata Cleanliness, Curation Lifecycle, and TimescaleDB Writes

- **Observation targets**:
  - **`bilibili_video_metadata` cleanliness (`decisions/0014`)**: Keep `bilibili_video_metadata` strictly scoped to clean canonical Bilibili video metadata; flag derived analytics, transient crawler flags, or unrelated workflow state leaking into it.
  - **Dual-layer annotation & curation (`decisions/0005`)**: Preserve separation between `VideoAnnotation` (human labeling) and `VideoCuration` (final archive decision), and ensure rejected candidate metadata stays retained for evaluation short-circuiting and classifier training rather than being purged.
  - **TimescaleDB snapshot writes (`decisions/0010`)**: Verify batch snapshot ingestion respects Bilibili's 30-`aid` batch cap, `video_snapshot` primary key `(aid, captured_at)`, `trg_update_latest_video_snapshot` monotonicity (`views` higher or `captured_at` newer), and `captured_at >= ...` lower bounds on every query reading `video_snapshot` so compressed 30-day chunks are excluded.
- **Investigation method**:
  - Trace `DiscoveryCandidateEvaluator`, `toMetadataInput`, `SnapshotService`, and `packages/snapshot-db/src/schema/` alongside `ensure-timescale.ts` and `*.db.test.ts` queries.
- **Consequence and exclusion guardrails**:
  - Never propose automatic retention policies that drop historical `video_snapshot` chunks (`ensure-timescale.ts` intentionally removes retention policies and compresses chunks older than 7 days).

## 4. ONNX Inference Isolation and Observability Alignment

- **Observation targets**:
  - **`IsolatedAkariClassifier` isolation and parent serialization (`decisions/0014`)**: Verify Akari ONNX inference runs inside the isolated worker (`akariWorker.ts` / `isolatedAkari.ts`) with parent-side request serialization, bounded inference deadlines (`inferenceDeadline`), clean crash/restart recovery without taking down the main crawler process, and matching `--external onnxruntime-node --external sharp` flags in `apps/crawler/package.json` and `Dockerfile`.
  - **`apps/embedding` service boundaries**: Verify `/health` readiness, ONNX/sharp native dependency parity, bounded batch/input sizes, and timeouts when called from `apps/backend` or search sync.
  - **OTel + SigNoz alignment (`decisions/0013`)**: Verify metrics flow through `@cvsa/observability` (`cvsa.crawler.events`, `cvsa.crawler.jobs.results`, `cvsa.crawler.queue.jobs`, `cvsa.crawler.tracking.overdue`, `cvsa.crawler.duration_ms`) and `SigNozMetricsClient` PromQL queries (`/api/v1/query_range`) with clean fallback to `crawler_stats_minute` when `SIGNOZ_API_URL` is unset. Flag ad-hoc custom TSDB tables or duplicate metric pipelines.
- **Investigation method**:
  - Inspect `apps/crawler/src/ml/`, `apps/embedding/src/`, `packages/observability/src/`, and `apps/crawler/src/crawler/stats/signozClient.ts` for deadline enforcement, worker crash recovery, and OTel metric/PromQL naming parity (`.` -> `_`).
- **Consequence and exclusion guardrails**:
  - Do not flag `IsolatedAkariClassifier` parent-side serialization as a "missing concurrency optimization" without profiler evidence; serialization is an intentional stability/memory boundary (`decisions/0014`). For measured latency or throughput bottlenecks, hand off to [perf-diagnosis](../../perf-diagnosis/SKILL.md).
