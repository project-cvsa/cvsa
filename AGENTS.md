# Instructions for Agents

CVSA (Chinese Vocal Synthesizer Archive) is an open-source Turborepo monorepo built with Bun, Elysia, Drizzle ORM, PostgreSQL/TimescaleDB, Zod, TypeScript, Biome, Astro/SolidJS, UnoCSS, and Fumadocs. Keep all shared instructions tool-agnostic and grounded in observable facts.

## 1. Repository Layout and Core Contracts

- **Top-level layout**: `apps/` (deployable services and sites), `packages/` (shared libraries and DB schemas), `scripts/` (local CLI utilities), `locale/` (`fanee` MF2 translations), and `apps/docs/content/` (knowledgebase).
- **Subproject discovery**: Subagents working inside any workspace must read its subproject `AGENTS.md` first.
- **Authoritative docs and tracking**: Consult [Engineering](apps/docs/content/engineering/index.md), [Repository](apps/docs/content/engineering/repository.md), [Architecture](apps/docs/content/engineering/architecture.md), [Specs](apps/docs/content/engineering/specs/index.md), [ADRs](apps/docs/content/decisions/index.md), [Products](apps/docs/content/products/index.md), [Product Decisions](apps/docs/content/products/decisions/index.md), [Plans](apps/docs/content/plans/index.md), [References](apps/docs/content/references/index.md), and [Glossary](apps/docs/content/glossary/index.md). Keep durable specs in `apps/docs/content/`, executable work in GitHub Issues (`gh`), and versioned changes in `jj`.
- **Module and layering invariants**: Follow [Testing](apps/docs/content/engineering/practices/testing.md) and [UI Collaboration](apps/docs/content/engineering/practices/ui-collaboration.md). Keep entrypoints thin (`<= 150` lines) and production modules focused (target `<= 400`, ceiling `500` lines). Maintain `Handler -> Service -> Repository`, validate inputs with Zod at HTTP/CLI boundaries via `@cvsa/contracts`, trust TypeScript inside the domain without redundant fallbacks, throw `AppError` from Services, and keep business logic and `try-catch` out of Elysia handlers.
- **Type safety and database boundaries**: Never use `any`, `as SomeType`, `@ts-ignore`/`@ts-expect-error` in first-party code, `z.any()`, or Elysia TypeBox (`t`). Import DB types from `@cvsa/db` or `@cvsa/snapshot-db`, and never alter DB schemas or migrations unless explicitly instructed.

## 2. Security, `jj`, and PR Hard Contracts

- **Credentials**: Never read `.env*` (non-example) files or print secret values (`@cvsa/env` owns runtime configuration). Stop immediately and report if genuine passwords, private tokens, or API keys appear in context.
- **Jujutsu (`jj`) safety**: Always use `jj --no-pager` (never raw `git` mutation commands: `commit`, `checkout`, `reset`, `push`, `rebase`, `merge`), never sweep or revert unrelated dirty files, and halt all writes immediately if the user questions an action rather than silently running `jj undo` or `jj abandon`.
- **Linear history and ownership**: Keep linear history branched off `main`, prepare a described target `@` before editing, leave zero empty or undescribed mutable commits, and never push directly to `main`. On a shared workspace, the coordinator owns all `jj` commands; subagents never run VCS commands.
- **Commits and PRs**: Follow [.agents/skills/jujutsu-vcs/SKILL.md](.agents/skills/jujutsu-vcs/SKILL.md) and [.agents/skills/github-pr-workflow/SKILL.md](.agents/skills/github-pr-workflow/SKILL.md). Keep Conventional Commit subjects and PR titles `<= 72` characters and format final Squash & Merge summaries per the PR workflow skill.

## 3. Autonomy, Request Analysis, and Outcome Ownership

- **Inspect context first**: On terse prompts (`"继续"`, raw error logs, or file references), check thread history and `jj` status—and dispatch a subagent to inspect files or logs—before acting. Keep questions, audits, reviews, and design discussions strictly read-only.
- **Human-agent boundaries**: Pause and confirm before executing remote deploys, DB schema/migration edits, destructive data operations, pushes/merges/rebases, or changing settled conclusions in `decisions/`, `products/decisions/`, `specs/`, or `plans/`. Own reversible engineering defaults inside approved scope without stalling for minor choices.
- **Scoped full-chain execution**: Once a task is approved—treating a terse affirmative (`1`, `好`, or `继续`) as approving the whole non-mutually-exclusive list—finish that scope end to end (code, removal of replaced paths and stale references, affected doc sync, and verification) without pausing mid-way.
- **No local hacks or gatekeeper bloat**: Never add ad-hoc repository workarounds for local shell quirks (such as `env -u BIOME_CONFIG_PATH`), inline external assets for local network issues, or unrequested regex gatekeeper tests.

## 4. Problem-Solving, Context Management, and Review Discipline

- **Discover and quantify first**: Inspect existing tools, configs, packages, and ADRs before writing custom glue. Quantify real data and traffic scale before adding architectural complexity, and respect settled ADRs.
- **Question premises instead of stacking patches**: Never silently revert settled architecture or apply a third patch to the same failing mechanism without inspecting `jj --no-pager log` and upstream contracts to decide whether to fix the root contract or delete the mechanism.
- **Coordinator boundary (hard contract)**: The coordinator (main agent) is **strictly forbidden** from directly reading repo source, config, doc, or log files, reading domain skills, running codebase investigations, or dumping raw line-by-line `diff --git` in the main thread. It only loads coordinator-owned skills (`orchestration`, `jujutsu-vcs`, `github-pr-workflow`, `response-style`), frames user intent, dispatches subagents with short unbiased pointer briefs (subagents inherit `AGENTS.md` and load domain skills themselves), owns shared-workspace `jj` metadata/mutations, and communicates with the user. Follow [.agents/skills/orchestration/SKILL.md](.agents/skills/orchestration/SKILL.md) and [Agent Collaboration](apps/docs/content/engineering/practices/agent-collaboration.md).
- **Independent zero-prior review**: Run 1 read-only zero-prior subagent review before code on high-stakes architecture, DB, or crawler-contract changes, and after code on large (`> 150` non-test LOC), auth, migration, crawler-lease, or deletion changes.
- **GUI discipline**: Never start dev servers or browsers to self-approve UI unless explicitly asked; follow [UI Collaboration](apps/docs/content/engineering/practices/ui-collaboration.md).

## 5. Documentation, Communication, and Verification Honesty

- **User-facing prose**: Follow [.agents/skills/response-style/SKILL.md](.agents/skills/response-style/SKILL.md) for all final user-facing replies; never inject user presentation rules into internal subagent prompts.
- **Documentation updates**: Follow [.agents/skills/docs-authoring/SKILL.md](.agents/skills/docs-authoring/SKILL.md) and [How We Docs](apps/docs/content/engineering/how-we-docs/index.md) when updating `apps/docs/content/` for changed behavior, contracts, paths, or commands. Never add `reviewed: true`, and always remove `reviewed: true` from frontmatter whenever editing a marked page.
- **Honest delivery reports**: Report observable behavior changes, newly introduced defaults, the exact verification tier reached (`bun run ci && bun run typecheck && bun run test`, touched subproject checks, and `apps/docs` checks when docs changed), and any unverified gaps plainly.

## 6. On-Demand Skills and Subproject `AGENTS.md`

Subagents load matching `.agents/skills/<name>/SKILL.md` files as work moves across phases; the coordinator loads only `orchestration`, `jujutsu-vcs`, `github-pr-workflow`, and `response-style`:

- Architecture, design, review, and perf: `orchestration`, `engineering-design`, `engineering-workflow`, `codebase-review`, `perf-diagnosis`
- Verification, VCS, PRs, and docs: `verify-and-test`, `jujutsu-vcs`, `github-pr-workflow`, `docs-authoring`
- Friction, instructions, and style: `friction-review`, `improve-instructions`, `response-style`
- Domain skills: `backend-catalog`, `crawler-and-snapshot`, `web-app`, `deploy-and-ops`

Subproject `AGENTS.md` files:
- **Apps**: [backend](apps/backend/AGENTS.md), [crawler](apps/crawler/AGENTS.md), [deploy](apps/deploy/AGENTS.md), [docs](apps/docs/AGENTS.md), [embedding](apps/embedding/AGENTS.md), [web](apps/web/AGENTS.md)
- **Packages**: [authentication](packages/authentication/AGENTS.md), [catalog](packages/catalog/AGENTS.md), [contracts](packages/contracts/AGENTS.md), [db](packages/db/AGENTS.md), [env](packages/env/AGENTS.md), [logger](packages/logger/AGENTS.md), [network-scheduler](packages/network-scheduler/AGENTS.md), [observability](packages/observability/AGENTS.md), [snapshot-db](packages/snapshot-db/AGENTS.md)
