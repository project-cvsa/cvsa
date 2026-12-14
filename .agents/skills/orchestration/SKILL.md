---
name: orchestration
description: Enforce the coordinator boundary prohibiting direct file reads, investigations, and bulk work. Use when dispatching subagents, splitting parallel tasks, managing context, coordinating workspaces, running independent reviews, or sizing local runs. Skip only inside a leaf subagent that does not delegate further.
---

# Subagent Orchestration

The coordinator (main agent) never reads repository or log files directly, never loads domain skills, never investigates codebases or logs, and never does bulk analysis or implementation in the main thread. It loads only coordinator-owned skills when needed, frames and normalizes user intent, dispatches and coordinates subagents, runs shared-workspace `jj` VCS commands (without raw `diff --git`/`show --git`), and communicates with the user—letting subagents inspect ground truth, follow repository rules directly, and own all reading, investigation, editing, and verification.

## 1. Coordinator Boundary and Subagent Briefs

Apply this hard boundary and unbiased, goal-oriented handoff discipline to every task (research, design, coding, and review):

- **Never read files, investigate, or do bulk work in the coordinator**: The coordinator must **never** read repository source/config/doc/log files or domain skill files/references, run codebase/log searches, audit raw diffs line by line, or do bulk analysis or editing in the main thread—no exceptions for quick lookups, small edits, `@file` prompts, pre-delegation orientation, or post-edit checks (subagents load domain skills themselves). Dispatch every file read, investigation, implementation, verification, and diff review to a subagent.
  - *Allowed direct coordinator actions*: (1) reading coordinator-owned skill files (`orchestration`, `jujutsu-vcs`, `github-pr-workflow`, `response-style`) only when needed for coordinator duties, (2) framing and normalizing user intent from conversation history, (3) dispatching, coordinating, and synthesizing subagents, (4) running shared-workspace `jj` VCS commands (`status`, `log`, `diff --stat`, `show --stat`, `describe`, `new`, `split`, `rebase`, `squash`, `bookmark`, `workspace`, `git fetch`/`push`, `metaedit`, `op`—excluding raw line-by-line `diff --git` and `show --git`) and read-only `gh` queries, and (5) communicating clearly with the user.
  - *Avoid*: User pastes an error or `@file`; coordinator reads the file, runs `rg`, or dumps `jj diff --git` in the main thread to "get context first" or "verify the worker's edit".
  - *Prefer*: User pastes an error or `@file`; coordinator immediately dispatches a read-only `research` subagent (or one worker subagent for a fix) with the verbatim prompt and path/error pointer, then acts on its report.
- **Keep briefs short and pointer-based**: Write one short paragraph (about 5–10 lines) with the user's goal, exact constraints, and relevant workspace or doc paths. Let the subagent inspect files and decide file-level edits instead of pre-reading files to paste code or dictate step-by-step plans.
- **Do not bias subagents with guesses**: Pass verbatim user intent, rejected options, and verified facts. Keep user requirements separate from working defaults, and omit your own hunches.
- **Research before swapping dependencies or architectures**: When the user asks to replace a library, UI primitive, queue/storage component, or architecture without naming the replacement, pause writer edits on that part and run a read-only `research` subagent first to inspect current usage and compare real candidates.
  - *Avoid*: User asks for a cleaner chart component in `apps/web`; coordinator guesses a library from memory and immediately tells writers to migrate.
  - *Prefer*: User asks for a cleaner chart component in `apps/web`; coordinator pauses chart edits, runs a read-only `research` subagent to compare options against SolidJS SSR and UnoCSS constraints, then decides or asks the user with that evidence.
- **Do not repeat inherited repo rules**: Subagents already load root `AGENTS.md`, subproject `AGENTS.md` files, and repository skills. Omit `bun run ci` command lists, `jj` rules, report templates, and user-facing Chinese prose rules (`response-style`) from internal subagent briefs.
- **Do not add unnecessary write restrictions**: State the goal and real constraints positively. Only specify non-overlapping file ownership when multiple writers share one workspace (§2).
  - *Avoid*: "Edit only `apps/crawler/src/crawler/` (do not touch `packages/` or run `jj`). I read `config.ts` and think the bug is a retry loop; rewrite lines 80–140, run `bun run ci`, `typecheck`, `test`, and summarize."
  - *Prefer*: "Goal: fix the stalled BullMQ retry behavior on Bilibili `-352` responses. Constraint: keep `@cvsa/contracts` error codes and `decisions/0007` stateless scheduling intact. Relevant paths: `apps/crawler/` and `packages/network-scheduler/`. Find the root cause, fix it cleanly, and verify."

## 2. When to Delegate and Run in Parallel

- **Keep tight debug loops in one worker**: Run tightly coupled edit-run-diagnose-fix loops inside a **single** dedicated worker subagent (reusing it via follow-up messages). Never split an inseparable diagnostic chain across blind workers, and never pull it into the coordinator thread.
- **Frame before fanning out**: On open-ended problems, clarify direction with the user—or run one bounded read-only `research` subagent—before launching wide parallel exploration.
- **Parallelize independent work only**: Run workers in parallel only on disjoint modules, independent comparisons, or separate code vs. docs tracks. For concurrent edits to the same files, use isolated workspaces (`jj workspace add`, see [jujutsu-vcs](../jujutsu-vcs/SKILL.md)).
- **Match model tier to task difficulty**: Use stronger models for architecture, hard multi-layer bugs, and reviews; use lighter models for bounded searches, log checks, mechanical edits, and build/test runs.
- **Manage worker lifecycle cleanly**: Leave healthy active workers running unless asked to stop them or one is stuck. Start a fresh context at major phase shifts and keep durable state in code, commits, and `apps/docs/content/` instead of extra state files.

## 3. Independent Code and Design Reviews

Run 1 read-only subagent with no author commentary in two cases (skip for routine small edits):

- **Before coding**: High-stakes architecture, PostgreSQL/TimescaleDB schema, CASL/auth, or crawler scheduling changes.
- **After coding**: Alongside full verification (`bun run ci && bun run typecheck && bun run test`) for large (>150 non-test LOC), auth/CASL, migration, or deletion changes.

Pass only the user's goal, hard constraints, and review scope (no author rationale or leading checklist). Ask the reviewer:
1. What will break first?
2. Were any unrequested constraints, silent fallbacks, or arbitrary constants, colors, or thresholds added?
3. Is there a simpler design?
4. For `apps/web` or curation/admin UI work: compare each element against established catalog archives and editorial/ops dashboards and note where ergonomics or layout break across viewports, locales, or data densities.

## 4. VCS Ownership, New Packages, and Local Execution

- **Shared workspace VCS**: The coordinator owns all `jj` commands. Prepare `@` per [jujutsu-vcs](../jujutsu-vcs/SKILL.md) before dispatching writers; afterward, check lightweight metadata (`jj --no-pager status`, `jj --no-pager log -r 'main..@'`, `jj --no-pager diff --stat`), delegate any line-by-line diff review to a read-only subagent, split mixed changes, and validate commits.
- **New packages**: Point the assigned worker to [Repository layout](../../../apps/docs/content/engineering/repository.md) and [Testing standards](../../../apps/docs/content/engineering/practices/testing.md) so it sets up an independent `package.json` using `@cvsa/typescript-config`, a short subproject `AGENTS.md`, `Dockerfile` `deps` stage parity when needed, passing verification checks, and minimal interfaces before building features.
- **Local resource sizing**: Require workers running local TimescaleDB backfills, ONNX inference (`apps/crawler` / `apps/embedding`), or full Compose stacks (`db`, `snapshot-db`, `redis`, `redis-cache`, `meili`) to size batch counts, concurrency, and memory against the host instead of copying production values.
- **Long-running scripts**: Require workers authoring migration or backfill scripts expected to run more than a few minutes to print progress, checkpoint or resume cleanly, and respect `idleTimeout: 0` on long DDL; wait for completion notifications instead of polling in loops or clicking through a browser when a CLI or API works.
