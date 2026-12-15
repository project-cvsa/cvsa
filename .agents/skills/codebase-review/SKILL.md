---
name: codebase-review
description: Conduct read-only codebase reviews across architecture, code clarity, tests, backend/storage/access, crawler/ingestion, UI/interaction, and CLI/build/delivery using neutral reconnaissance, composable modules, real tools, and counter-evidence checks. Use when surveying a codebase or auditing for architectural issues, redundant mechanisms, reimplementations, or hidden logic. Skip for small bug fixes, post-edit verification runs (use verify-and-test), or greenfield design exploration (use engineering-design).
---

# Codebase Review

Stay strictly read-only unless the user explicitly asks to switch from review to implementation. Never edit source files, tests, manifests, lockfiles, or VCS state during a review, never launch dev servers or browsers unless requested ([UI Collaboration](../../../apps/docs/content/engineering/practices/ui-collaboration.md)), and never read `.env*` files (except `.env*.example`) or print secret values. When a review is requested inside a coordinator thread governed by [orchestration](../orchestration/SKILL.md), delegate Phase 1 reconnaissance, Phase 2 module reviews, and Phase 3 `HEAD` counter-evidence verification to read-only subagent(s) and limit the coordinator to synthesizing and deduplicating their already-verified findings without reading repository files directly; single-agent hosts and leaf subagents execute all phases directly.

## 1. Core Boundaries and Stance

- **Decisions as context, not blind authority**: Read code and runtime behavior from first principles before rationale docs whenever prior assumptions might bias judgment, then cross-check against [Repository layout](../../../apps/docs/content/engineering/repository.md), [Architecture decisions](../../../apps/docs/content/decisions/index.md), [Product decisions](../../../apps/docs/content/products/decisions/index.md), and domain specs. Classify findings into three distinct buckets:
  - **Implementation waste inside active decisions**: Dead code, duplicate paths, hidden hacks, or leftover workarounds serving no settled goal.
  - **Decisions whose revisit conditions are met**: Choices whose premises have shifted; report separately as candidates to supersede rather than code bugs.
  - **Drifted or unrecorded contracts**: Active code diverging from documented contracts, or undocumented behavior acting as an informal contract.
- **Recognize settled CVSA architecture decisions before flagging omissions**: Cross-check `apps/docs/content/decisions/` (`0001`–`0016`) and `apps/docs/content/products/decisions/` (`0001`–`0003`) before treating intentional simplicity as a defect—in particular:
  - `decisions/0007`: Stateless `@cvsa/network-scheduler` (do not flag missing circuit breakers, auto-offline state machines, or queue pauses as bugs unless revisit conditions hold).
  - `decisions/0008`: Dual-Redis separation (`redis` for BullMQ queues, `redis-cache` for cache/rate limits), BullMQ `prioritized` state semantics, no `commandTimeout` on BullMQ `Worker` blocking connections, and `removeOnComplete` retention powering admin UI views.
  - `decisions/0010`: 30-day TimescaleDB chunks on `video_snapshot`, trigger-maintained `latest_video_snapshot`, and mandatory time lower bounds (`captured_at >= ...`) for chunk exclusion.
  - `decisions/0012`: Minimal PostgreSQL/TimescaleDB Docker Compose `-c` flags with no committed `postgresql.conf`.
  - `decisions/0013`: OpenTelemetry + SigNoz PromQL observability without DIY TSDB proliferation.
  - `decisions/0014`: Keeping `bilibili_video_metadata` clean of derived clutter and serializing `IsolatedAkariClassifier` inference on the parent side.
- **No static guesswork on future plans**: Never infer from small size, missing CI, or light test coverage that a workspace is throwaway or needs enterprise scaffolding. Separate judgments that depend on future plans or external context into *Needs Confirmation*.
- **Consequence threshold, not style nitpicking**: Reject findings backed only by abstract principles or hypothetical scale. Conversely, report repo-wide omissions with concrete failure or maintenance consequences (such as missing timeouts, silent exception swallowing, unvalidated boundaries, or untested critical paths) even when the codebase is internally consistent.

## 2. Composable Review Workflow

Run phases in order. Do not preload review modules before Phase 1 reconnaissance completes—loading checklists upfront anchors attention onto textbook patterns and hides system-specific defects.

### Phase 1: Neutral Reconnaissance (Before Loading Modules)

1. **Map structure without body-reading large targets**: For targets over ~50 files, inspect directory layout, `package.json` manifests, `bun.lock`, `turbo.json`, entrypoints, `@cvsa/contracts` schemas, and top-level control flow without reading business function bodies.
2. **Read VCS history for churn and timeline**: Check recent commit history and co-change patterns (`jj --no-pager log` or `git log --stat`) to locate high-churn hotspots and distinguish legacy code from active migrations (never treat legacy code as the standard and penalize newer migrations).
3. **Outline outlier large files**: For unusually large files, inspect only imports, top-level symbols, and external caller groups first to see whether disjoint responsibility clusters are tangled inside.
4. **Extract verifiable baseline claims**: Collect concrete statements from touched `AGENTS.md` files, `apps/docs/content/`, and decision records (paths, commands, invariants, boundaries) to verify later.
5. **Run read-only native baseline checks**: Run existing read-only checks where available (`env -u BIOME_CONFIG_PATH bun run ci`, `bun run --cwd <dir> typecheck`, offline unit tests, `docker compose config --quiet`) to record current ground truth without modifying files.

### Phase 2: Select Modules and Trace Real Execution

Select **only** the modules and repo standards that match the user's explicit request or Phase 1 target characteristics.

- **Trace first, scan second**: Trace 2–4 end-to-end execution paths through primary entrypoints before pulling bulk static-analysis output into context.
- **Use real tools over regex approximations**: Prefer project-native Biome, `tsc --noEmit`, `fanee check --unused`, `bun test` / Vitest, and PostgreSQL/TimescaleDB `EXPLAIN (ANALYZE, BUFFERS)` first. When structural search, dead-code analysis, dependency graphs, duplication, or complexity metrics are needed, invoke real tools in isolated execution (`ast-grep`, `bunx`) without editing target manifests or lockfiles. Never emulate cross-file references or AST matching with fragile regexes.
- **Macro-vs-micro triage**: Whenever a function looks tangled, ask whether local restructuring (early returns, clearer intermediate names, simplified conditions) would make it clear. If yes, treat it as local clarity; if unrelated responsibilities remain mixed afterward, diagnose the macro boundary root cause instead of emitting local style nits.
- **Execution topology**: Single-agent hosts and leaf subagents execute the workflow sequentially in one context. When the host supports subagents, dispatch read-only subagents with neutral scope and one module each for independent domains or packages; under [orchestration](../orchestration/SKILL.md), a coordinator delegates Phase 1–3 inspection and `HEAD` verification to read-only subagent(s) and only synthesizes and deduplicates their verified findings.

### Phase 3: Active Counter-Evidence Verification and Root-Cause Deduplication

Before including any candidate finding, verify it against current `HEAD` (inside the reviewing subagent or single-agent context—never by reading files directly in a coordinator thread) and actively look for reasons it could be wrong:

- Check dynamic loading, Elysia route registration, BullMQ worker processors, `apps/web` Astro/SolidJS island imports, `package.json` exports, and CLI scripts; mark symbols with unobservable external callers as *Needs Confirmation* instead of declaring them dead.
- Separate type-only references (`@api-contract` Eden Treaty types) from runtime usage, legacy paths from active migrations via VCS timeline, and local dev/test configs from production runtime code.
- **Merge by root cause**: Modules organize coverage, not report headings. If one design flaw surfaces across architecture, wheel-reinvention, and local clarity, collapse it into a single root-cause finding listing all affected surfaces.

### Phase 4: Coverage Check, Honest Blind Spots, and Delivery

- **Coverage floor**: Stop expanding once every top-level module in scope has a verified role, every primary entrypoint and external boundary has at least one traced path, top churn hotspots and high-dependency modules are inspected, baseline checks and doc claims are verified, and 2–3 additional paths reveal no new failure mechanisms.
- **Declare read-only blind spots explicitly**: State what local static review could not observe—production traffic and live Redis/TimescaleDB/SigNoz state, live Bilibili anti-bot behavior, out-of-repo callers, unwritten product plans, timing-sensitive concurrency races, human visual/perceptual judgment ([UI Collaboration](../../../apps/docs/content/engineering/practices/ui-collaboration.md)), and any subtrees skipped due to scope limits.

## 3. Composable Review Modules (`references/`)

Load only the modules triggered by the user prompt or Phase 1 findings. Each file is self-contained and states observation targets, investigation methods, and exclusion guardrails.

### Cross-Cutting Engineering Perspectives

| Module | Load when |
| :--- | :--- |
| [Architecture and boundaries](references/architecture-and-boundaries.md) | Reviewing module structure, large files, data models, ad-hoc workarounds, hand-rolled wheels vs. standard libraries, or proposing deletions and refactors |
| [Code clarity and tests](references/code-clarity-and-tests.md) | Reviewing local readability, exposing hidden constants/fallbacks/behaviors for non-code-reading owners, or evaluating test truthfulness and testability |

### Problem-Domain Perspectives

| Module | Load when |
| :--- | :--- |
| [Backend, storage, and access](references/backend-storage-and-access.md) | Target includes `apps/backend`, `@cvsa/db`, `@cvsa/snapshot-db` SQL/schemas/migrations, `@cvsa/authentication` / CASL, `@cvsa/catalog`, Meilisearch, or `@cvsa/env` |
| [Crawler and ingestion](references/crawler-and-ingestion.md) | Target touches `apps/crawler`, `@cvsa/network-scheduler`, `apps/embedding`, Bilibili API/WBI signing, BullMQ/Redis queues, ONNX classification, or TimescaleDB snapshot ingestion |
| [UI and interaction](references/ui-and-interaction.md) | Target includes `apps/web` (Astro SSR, SolidJS islands, UnoCSS tokens, `fanee` i18n, `@lib/api`) or `apps/docs` interactive UI |
| [CLI, build, and delivery](references/cli-build-and-delivery.md) | Target includes root scripts, `turbo.json`, `apps/deploy`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/`, migration/seed scripts, `apps/docs/`, or agent instructions |

## 4. Repository Standards Routing (Zero Duplication)

Do not re-derive package conventions inside review notes. Route directly to the owning repository document whenever reviewing a touched workspace or surface:

- **Subproject `AGENTS.md` files**:
  - Apps: [apps/backend](../../../apps/backend/AGENTS.md), [apps/crawler](../../../apps/crawler/AGENTS.md), [apps/deploy](../../../apps/deploy/AGENTS.md), [apps/docs](../../../apps/docs/AGENTS.md), [apps/embedding](../../../apps/embedding/AGENTS.md), [apps/web](../../../apps/web/AGENTS.md)
  - Packages: [packages/authentication](../../../packages/authentication/AGENTS.md), [packages/catalog](../../../packages/catalog/AGENTS.md), [packages/contracts](../../../packages/contracts/AGENTS.md), [packages/db](../../../packages/db/AGENTS.md), [packages/env](../../../packages/env/AGENTS.md), [packages/logger](../../../packages/logger/AGENTS.md), [packages/network-scheduler](../../../packages/network-scheduler/AGENTS.md), [packages/observability](../../../packages/observability/AGENTS.md), [packages/snapshot-db](../../../packages/snapshot-db/AGENTS.md)
- **Cross-package practices and sibling skills**:
  - Layout, architecture, and decisions: [Repository layout](../../../apps/docs/content/engineering/repository.md), [Architecture](../../../apps/docs/content/engineering/architecture.md), [Decisions](../../../apps/docs/content/decisions/index.md), [Product decisions](../../../apps/docs/content/products/decisions/index.md)
  - Testing and verification: [Testing standards](../../../apps/docs/content/engineering/practices/testing.md), [verify-and-test](../verify-and-test/SKILL.md)
  - Domain skills: [backend-catalog](../backend-catalog/SKILL.md), [crawler-and-snapshot](../crawler-and-snapshot/SKILL.md), [web-app](../web-app/SKILL.md), [deploy-and-ops](../deploy-and-ops/SKILL.md)
  - Performance diagnosis (PostgreSQL/TimescaleDB, Redis, SigNoz/OTel, ONNX, Docker): [perf-diagnosis](../perf-diagnosis/SKILL.md)
  - Greenfield design exploration or re-architecture: [engineering-design](../engineering-design/SKILL.md)

## 5. Output Structure

Deliver findings organized by root cause and diagnostic question—never as a chronological file-by-file log:

1. **Scope, baseline, and blind spots**: Target scope, native check status, areas traced vs. scanned, and explicit read-only blind spots.
2. **Confirmed findings (grouped by root cause)**: For each finding, state the classification (implementation waste, drifted contract, or revisit-ready decision), concrete mechanism and impact, verified `HEAD` evidence (file/line, call chain, tool output, or commit history), counter-evidence check explaining why it is not an intentional trade-off or false positive, and what to keep versus change or remove (including the cost of leaving it as-is).
3. **Needs confirmation**: Items requiring external context, out-of-repo caller checks, maintainer constraints, or roadmap decisions—kept strictly separate from confirmed defects.
