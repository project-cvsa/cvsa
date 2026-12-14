# CLI, Build, and Engineering Delivery

Use this module when reviewing root and workspace `package.json` scripts, `turbo.json`, `apps/deploy`, `Dockerfile`, `docker-compose.yml`, `.github/workflows/`, operational scripts (`apps/crawler/scripts/`, `packages/{db,snapshot-db}/scripts/`), `apps/docs/`, or agent instructions (`AGENTS.md`, `.agents/skills/`). Route deployment and docs contracts to [deploy-and-ops](../../deploy-and-ops/SKILL.md), [CI/CD and Deployment reference](../../../../apps/docs/content/references/ci-cd-and-deployment.md), [apps/deploy/AGENTS.md](../../../../apps/deploy/AGENTS.md), and [apps/docs/AGENTS.md](../../../../apps/docs/AGENTS.md).

## 1. Real-User Script and Command Walkthrough

- **Observation targets**:
  - Accuracy and usability of operational scripts (`apps/deploy/src/plan.ts`, `apps/crawler/scripts/seed-tracking.ts`, `apps/crawler/scripts/migrate-legacy.ts`, `packages/db/scripts/migrate.ts`, `packages/snapshot-db/scripts/ensure-timescale.ts`), root `package.json` commands, exit codes, and actionable error messages when invoked with missing env vars or invalid arguments.
  - Working-directory assumptions (`--cwd` vs. repo root), environment overrides (`BIOME_CONFIG_PATH` shadowing repo `biome.json`), and silent success on partial failures.
- **Investigation method**:
  - Do not trust script source code alone—run strictly read-only invocations (such as `docker compose config --quiet`, `--help` where supported, read-only unit tests in `apps/deploy`, and `env -u BIOME_CONFIG_PATH bun run ci`) and compare actual output and exit codes against documented behavior.
  - Check whether failure output explains what failed and how to recover without reading script internals.
- **Consequence and exclusion guardrails**:
  - Keep every command strictly read-only (never run destructive resets, live deploys, image pushes, or production migrations during review). Report mismatches between advertised and actual behavior, broken argument handling, wrong exit codes, or unactionable errors.

## 2. Single Source of Truth for Workspaces, Cascades, and Docker Manifests

- **Observation targets**:
  - Drift across duplicated workspace and service registries:
    - Root `Dockerfile` `deps` stage copying all workspace `package.json` manifests (missing a new workspace breaks `bun install --frozen-lockfile`).
    - `apps/deploy/src/plan.ts` service list (`backend`, `crawler`, `embedding`, `web`), `NON_CODE_PATTERNS`, `isGlobalImpactFile`, and cascade rules (`@cvsa/crawler` -> `@cvsa/backend`, `@cvsa/backend` -> `@cvsa/web`).
    - `turbo.json` task inputs/outputs and `dependsOn` chains (`^build`, `setup`, `test:reset`).
    - `.github/workflows/{ci,deploy,build-docs}.yml` service lists, `.env.example` copy steps, and Bun version pin (`packageManager` in root `package.json` vs. `setup-bun` version vs. `Dockerfile` `oven/bun:<ver>-debian`).
- **Investigation method**:
  - Diff the actual `apps/*` and `packages/*` directories against `Dockerfile`, `apps/deploy/src/plan.ts`, `turbo.json`, `docker-compose.yml`, and `.github/workflows/*.yml`.
  - Trace what happens when a shared package (such as `@cvsa/contracts`, `@cvsa/env`, or `@cvsa/network-scheduler`) changes: does `plan.ts` trigger the right container builds, and does `turbo.json` invalidate dependent tests/typechecks?
- **Consequence and exclusion guardrails**:
  - Report duplication only when the same list, version pin, or cascade rule exists in multiple places and has drifted or will silently break on the next workspace/dependency change.

## 3. Build, Container Packaging, and Local-vs-CI Parity

- **Observation targets**:
  - Reproducibility and lockfile integrity: `bun.lock` consistency, `--frozen-lockfile`, `bun build --external` native packages (`onnxruntime-node`, `sharp`, `header-generator`, `opencc`) matching the exact versions installed in `Dockerfile` runtime stages, and `dist/drizzle` migrations copied into `backend` and `crawler` build outputs.
  - Runtime container hygiene: `Dockerfile` `HEALTHCHECK` endpoints (`web` `Host: zh.projectcvsa.com`, `embedding` `/health`), startup migration ordering (`migrate.js` -> `ensure-timescale.js` -> `index.js`), minimal Postgres Compose `-c listen_addresses=* -c shared_preload_libraries=...` flags (`decisions/0012`—do not flag the absence of a committed `postgresql.conf`), and `apps/deploy` atomic candidate override validation (`config --quiet` -> `pull` -> `up -d --no-deps --no-build --wait` -> atomic rename -> `removeStaleImages`).
  - Local-vs-CI parity: drift between local checks (`bun run ci && bun run typecheck && bun run test`) and `.github/workflows/ci.yml` (different Bun versions, missing `fanee check --unused`, `bunx turbo build`, or `docker compose config --quiet`).
- **Investigation method**:
  - Compare root `package.json`, workspace `build` scripts, `Dockerfile`, `docker-compose.yml`, and `.github/workflows/*.yml` side by side.
  - Verify `docker compose config --quiet` and check `plan.ts` tests without triggering builds or container mutations.
- **Consequence and exclusion guardrails**:
  - Evaluate toolchains by reproducibility, dependency parity, and clean failure handling—never flag Bun, Turborepo, or Docker Compose merely because another tool is fashionable. Report host-only verification gaps (such as Linux container builds or live GHCR/VPS webhook execution not runnable locally) as read-only blind spots.

## 4. Documentation and Agent-Instruction Accuracy

- **Observation targets**:
  - Concrete factual claims in `apps/docs/content/`, subproject `AGENTS.md` files, and `.agents/skills/` that contradict current code or runtime behavior: broken relative or Fumadocs links (`./file.md`, `/zh/...`, GitHub `blob/main/...`), removed or renamed paths, stale `package.json` scripts or env vars, stale `meta.json` entries, contradictory rules across sibling layers, or active code that drifted from settled `decisions/` or `engineering/specs/`.
  - `reviewed: true` pages containing drifted facts (flag as candidates to update and strip `reviewed: true` when edits are authorized).
  - Missing brief rationale comments beside genuinely counter-intuitive workarounds (such as `new SQL({ bigint: true })`, `idleTimeout: 0`, or no `commandTimeout` on BullMQ Workers) where future edits risk reintroducing bugs.
- **Investigation method**:
  - Extract concrete references (file paths, commands, env vars, architectural boundaries, ADR citations) from touched docs and instruction files, then verify each against `HEAD` files and actual command output.
  - Check whether conflicting old and new conventions coexist without naming which one is authoritative.
- **Consequence and exclusion guardrails**:
  - Never demand boilerplate JSDoc or play-by-play comments on clear code. Flag only stale/misleading claims, broken links, conflicting rules that misdirect contributors or agents, and undocumented non-obvious invariants.
