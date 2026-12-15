---
name: deploy-and-ops
description: Manage `apps/deploy`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/`, and `packages/env` (release planning, multi-stage Bun container builds, webhook deploy daemon, dual-Redis and Postgres Compose invariants, and production operation guardrails). Use when changing CI/CD workflows, Dockerfiles, Compose topology, workspace packages, or deployment scripts. Skip for application feature logic in `apps/web`, `apps/backend`, or `apps/crawler` unless build inputs or env contracts change.
---

# Deployment, CI/CD & Production Operations

Follow CVSA's immutable-image CI/CD pipeline, minimal Compose philosophy, and strict production safety boundaries across `apps/deploy`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/`, and `packages/env`.

Authoritative references & ADRs:
- [CI/CD & Deployment Reference](../../../apps/docs/content/references/ci-cd-and-deployment.md), [TimescaleDB & Drizzle Reference](../../../apps/docs/content/references/timescaledb-and-drizzle.md), [Observability & SigNoz Reference](../../../apps/docs/content/references/observability-and-signoz.md)
- [ADR 0008: Dual Redis & BullMQ](../../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md), [ADR 0009: Drizzle, Bun SQL & Service Bundling](../../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md), [ADR 0011: Monorepo Boundaries & Contracts](../../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md), [ADR 0012: Incremental Deploy & Minimal Compose](../../../apps/docs/content/decisions/0012-incremental-deploy-and-minimal-compose-defaults.md), and [ADR 0013: OTel & SigNoz](../../../apps/docs/content/decisions/0013-otel-signoz-promql-observability.md)

## 1. Pure-TS `apps/deploy` Webhook Daemon

- **Read-only `.env` & credential hygiene**: The daemon reads host `.env` via systemd `EnvironmentFile` and never mutates `.env` or logs `DEPLOY_WEBHOOK_SECRET`, registry credentials, or env secrets. Requests enforce a `16 KB` body cap, `timingSafeEqual` bearer auth, `DeployRequestSchema`, and `409` concurrency rejection.
- **Per-service `sha-<12>` pinning with deep-merge**: `DeploymentService` reads the existing `docker-compose.override.yml`, deep-merges only the requested service `image` tags (`${IMAGE_REGISTRY:-ghcr.io/project-cvsa}/cvsa-<service>:sha-<12>`), and preserves host-local overrides such as external `signoz-net` network attachments.
- **Atomic file writes & compose verification**: Write `.deploy.state.json`, `.deploy.candidate.json`, and `docker-compose.override.yml` atomically via `.tmp` + `rename`. Validate with `docker compose ... config --quiet`, run `pull`, then `up -d --no-deps --no-build --wait --wait-timeout 180 <services...>`, and promote the candidate override **only after** containers report healthy.
- **Non-blocking repo sync & GHCR auth**: Run `git pull --ff-only` as best-effort (warn without blocking deployment of already-pushed GHCR images), with host Docker authenticated to GHCR for image pulls.
- **Targeted image cleanup**: `removeStaleImages` (`apps/deploy/src/imageCleanup.ts`) removes only unreferenced `sha-*` tags belonging to the deployed CVSA service repositories. Never run `docker image prune -a` or delete `:latest` or infrastructure images (`postgres`, `timescaledb`, `redis`, `meilisearch`).
- **Systemd unit & self-update caveat**: `cvsa-deploy.service` (`apps/deploy/cvsa-deploy.service.template`) must set an explicit `PATH` containing Bun and Docker binaries. When `apps/deploy` itself changes on `main`, an operator must manually restart `cvsa-deploy.service` on the host—the daemon does not restart itself mid-deployment.

## 2. `apps/deploy/src/plan.ts` Release Planner

- **Fail-closed execution**: Never swallow `git diff --name-only` or `turbo ls --affected` failures. Non-zero exit codes or malformed JSON must fail the workflow immediately rather than silently skipping builds.
- **Non-code denylist (`NON_CODE_PATTERNS`)**: Skip builds only when every changed path matches explicitly ignored docs/editor/metadata patterns (`*.md`, `apps/docs/**`, `.github/workflows/build-docs.yml`, IDE folders).
- **Global-impact rule (`isGlobalImpactFile`)**: Any non-doc change under `locale/**` or outside `apps/` and `packages/` (root `package.json`, `bun.lock`, `turbo.json`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/deploy.yml`) must trigger all 4 services (`backend`, `crawler`, `embedding`, `web`).
- **Turbo DAG + explicit contract cascades**: Start from `turbo ls --affected`, then apply explicit type-only contract cascades (`@cvsa/crawler -> @cvsa/backend -> @cvsa/web`). Because `@embedding-contract` (`apps/embedding/src/apiContract.ts`) is also a type-only bridge, verify whether `apps/backend` must rebuild whenever `apps/embedding/src/apiContract.ts` or `packages/contracts/src/embedding.ts` changes.

## 3. Multi-Stage `Dockerfile` & `bun build` Bundling (`decisions/0011`)

- **Keep `deps` stage workspace manifests complete**: The `deps` stage explicitly copies the root `package.json`, `bun.lock`, `turbo.json`, and every workspace `package.json` before running `bun install --frozen-lockfile --ignore-scripts`. Whenever you add, rename, or remove a workspace under `apps/*` or `packages/*`, update `Dockerfile` in the same change.
- **Externalize native addons only**: Bundle JS/TS workspaces with `bun build` and mark only native/binary addons `--external` (`onnxruntime-node`, `sharp`, `opencc`, `header-generator`), installing those exact packages cleanly into their runtime layers (`crawler`, `embedding`, `web`).

## 4. Clean `docker-compose.yml` Invariants (`decisions/0008`, `0009`, `0012`)

- **Minimal Postgres & TimescaleDB flags only**: Pass only mandatory startup flags via Compose `command`:
  - `db`: `postgres -c listen_addresses=* -c shared_preload_libraries=pg_stat_statements`
  - `snapshot-db`: `postgres -c listen_addresses=* -c shared_preload_libraries=timescaledb,pg_stat_statements`
  - **Never** commit `docker/config/*.conf` files that replace `postgresql.conf` (which can silently drop `listen_addresses='*'`), and **never** commit speculative `-c` memory or planner tuning flags.
- **Service-name healthchecks**: Probe `db` and `snapshot-db` using `-h db` and `-h snapshot-db` (not `127.0.0.1`) so container readiness verifies TCP listener availability across the Compose network.
- **Dual-Redis isolation**:
  - `redis` (`6379`): Persistent BullMQ queues & coordination state (`--maxmemory-policy noeviction`, RDB snapshots only, `--appendonly no`).
  - `redis-cache` (`6380` host -> `6379` container): Ephemeral cache, sessions, and rate limiters (`--save ""`, `--appendonly no`, `--maxmemory-policy allkeys-lru`).
  - In `@cvsa/env`, keep `REDIS_CACHE_URL` falling back to `REDIS_URL` when unset for minimal local/test setups.
- **Fixed internal ports, decoupled host bindings**: Keep container internal ports fixed (`web: 10199`, `backend: 16412`, `crawler: 16413`, `embedding: 14900`, `db/snapshot-db: 5432`, `redis/redis-cache: 6379`, `meili: 7700`) and expose host mappings via `${*_BIND_IP:-127.0.0.1}:${*_PORT}:<internal>`.

## 5. Production Operations Guardrails

- **Separate local dev from production (`cvsa-uk-01`)**: Verify hostnames, ports, and container contexts before inspecting logs or running diagnostics—never confuse local Docker dev databases/logs with production on `cvsa-uk-01`.
- **Explicit approval for remote or destructive actions**: Never trigger remote deploys, restart production services, run production migrations, or execute mutating SQL against production without explicit user approval.
- **Safe large-table operations**: For 100M+ row TimescaleDB/Postgres tables (`video_snapshot`), use chunked/batched or streaming queries instead of single-transaction full-table updates/deletes, and disable `idleTimeout` (`idleTimeout: 0`) for long DDL.

## 6. Verification

Follow the `verify-and-test` skill before concluding changes in `apps/deploy`, `Dockerfile`, or `docker-compose.yml`:

```bash
bun run --cwd apps/deploy typecheck
bun run --cwd apps/deploy test
docker compose config --quiet
bun run ci
```
