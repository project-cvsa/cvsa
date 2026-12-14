# Architecture, Boundaries, and Deletion Proof

Use this module to diagnose structural friction, data-modeling defects, ad-hoc workarounds, redundant wheel-reinvention, dependency drift, and safe deletion boundaries across CVSA workspaces. Follow the owning subproject's `AGENTS.md`, [Architecture](../../../../apps/docs/content/engineering/architecture.md), and [Architecture decisions](../../../../apps/docs/content/decisions/index.md) for repository-specific layering rules.

## 1. Module Boundaries, Cohesion, and Layering

- **Observation targets**:
  - Cross-workspace and layer boundaries: `Handler -> Service -> Repository` discipline (`decisions/0002`), `@cvsa/contracts` as single source of shared Zod schemas and DTOs (no Elysia TypeBox `t`, no ad-hoc duplicate DTOs in `apps/web` or `apps/crawler`), strict isolation between catalog DB (`@cvsa/db`) and time-series DB (`@cvsa/snapshot-db`, `decisions/0001`), configuration through `@cvsa/env`, and logging/telemetry through `@cvsa/logger` and `@cvsa/observability`.
  - Business logic or `try-catch` leaking into Elysia handlers instead of Services throwing `AppError`, or third-party SDK/DB driver types leaking across public package boundaries.
  - Unusually large files mixing unrelated responsibilities, co-change explosion (one routine edit touching many files across layers), and pure pass-through wrapper layers that forward calls without translating contracts or enforcing invariants.
  - Lifecycle separation between the active mainline, intentionally kept migration/seed utilities (`apps/crawler/scripts/`), and half-finished migrations leaving old and new abstractions side by side.
- **Investigation method**:
  - Before reading a large file's bodies, inspect its import list, top-level symbols, and which external modules import which symbols; check whether it partitions into disjoint responsibility clusters with separate dependencies and separate callers.
  - Cross-reference VCS co-change pairs and commit chronology to distinguish an in-progress migration from stale legacy code, and ground change-impact arguments in real past commits or existing sibling variants rather than invented hypothetical requirements.
  - Trace one representative request or job item across every wrapper layer (e.g., `apps/web` `@lib/api` -> Elysia handler -> Service -> Repository -> Drizzle, or BullMQ worker -> Service -> `@cvsa/snapshot-db`) to measure how many layers add real validation, transformation, or isolation versus empty indirection.
- **Consequence and exclusion guardrails**:
  - Never flag a file solely for line count or for lacking extra textbook abstractions (such as DI containers). Cohesive long files (such as uniform Drizzle table schemas, route tables, or Zod contract modules with shared callers) are fine; report only when disjoint clusters, change amplification, or conflicting parallel implementations create concrete coupling or maintenance friction.

## 2. Data Modeling and Upstream-Cause Tracing

- **Observation targets**:
  - Concept and semantic drift where one entity (`Song`, `Artist`, `Singer`, `Voicebank`, `VideoTracking`, `VideoSnapshot`, `VideoAnnotation`, `VideoCuration`) changes names, units (`aid` bigint vs string, `Temporal.Instant` vs epoch ms/sec), or field meanings across `@cvsa/contracts`, services, persistence, and UI.
  - Data shapes that push structural invariants into scattered runtime checks (flat objects with many nullable fields guarded everywhere by `if (a && !b)`, repeated hand-marshaling between nearly identical objects, or linear ID scans).
  - Ad-hoc downstream complexity: parsing strings, guessing missing fields, stacking fallback defaults, or adding special-case branches downstream of an owned producer.
- **Investigation method**:
  - Pull the core Zod schemas from `packages/contracts/` and DB schemas from `packages/db/` or `packages/snapshot-db/`, then track one concept end to end from ingestion to persistence and API/UI output.
  - Whenever you encounter conversion glue, parsing, fallback defaults, or special-case guards, trace **one step upstream**: determine whether the irregularity comes from an uncontrollable external boundary (such as Bilibili search summaries vs detail responses) or from an owned upstream module emitting the wrong shape or skipping Zod validation.
  - Compare sibling modules solving the same recurring need (config parsing, pagination, error mapping, retries, Redis key naming, logging context) horizontally for incompatible homegrown mechanisms solving the same job.
- **Consequence and exclusion guardrails**:
  - Plain objects or lightweight helpers in thin scripts or local transforms are acceptable. Report modeling or ad-hoc issues only when upstream/downstream mismatch causes brittle parsing, repeated manual conversions, contradictory semantics, or divergent mechanisms across sibling modules.

## 3. Hand-Rolled Wheels and Dependencies

- **Observation targets**:
  - Custom utilities or infrastructure that duplicate Bun/TypeScript runtime capabilities, dependencies already declared in workspace `package.json` manifests (`zod`, `drizzle-orm`, `bullmq`, `ioredis`, `cva`, `fanee`, `@casl/ability`), or mature ecosystem libraries.
  - Overlapping third-party libraries performing the same role inside one workspace, oversized dependencies pulled in for a trivial helper, or native dependencies (`onnxruntime-node`, `sharp`, `opencc`, `header-generator`) drifting between `package.json`, `bun build --external`, and `Dockerfile`.
- **Investigation method**:
  - Compare custom helpers and non-domain utility directories against Bun built-ins and the workspace's existing `package.json` and root `bun.lock` first.
  - For standalone hand-rolled subsystems where no equivalent library is installed, check commit history and edge-case coverage: look for repeated bug-fix commits, missing standard edge-case handling, or non-domain infrastructure volume outweighing core domain code.
- **Consequence and exclusion guardrails**:
  - Never recommend swapping a working library merely because a newer library is popular, and never condemn intentional zero-dependency code reflexively.
  - Report a hand-rolled wheel only when objective evidence holds: (a) it bypasses an already-installed library or runtime capability, or (b) it shows missing edge-case behavior, repeated fix churn, or disproportionate maintenance burden. When no doc states whether a custom implementation was intentional, present library replacement as an option under *Needs Confirmation* rather than a mandate.

## 4. External Contracts and Consumer-Traced Deletion Proof

- **Observation targets**:
  - Public exports (`package.json` `exports`, `@cvsa/contracts` schemas, `@api-contract` Elysia route types consumed by `apps/web`, HTTP routes, webhook endpoints in `apps/deploy`, CLI scripts in `package.json`) versus internal helpers.
  - Candidate dead code, obsolete compatibility shims, single-implementation factories, and leftover workarounds whose original trigger no longer exists.
- **Investigation method**:
  - Never judge obsolescence by names (`v1`, `legacy`, `old`) or directory size. Trace every consumer across all 16 CVSA workspaces (`apps/*`, `packages/*`), `Dockerfile`, `docker-compose.yml`, `.github/workflows/`, and `apps/docs/` using real symbol/AST search rather than text guesses.
  - Check dynamic dispatch points (Elysia plugin mounts, BullMQ job names, Astro page/island imports, `fanee` locale keys, `package.json` scripts) before calling a symbol unused.
  - Confirm that a function tested only by its own isolated unit test has zero production callers before proposing deletion.
- **Consequence and exclusion guardrails**:
  - Public HTTP routes, exported package symbols, or crawler/webhook endpoints whose external callers cannot be observed inside this repository belong in *Needs Confirmation*—never classify them as proven dead code.
