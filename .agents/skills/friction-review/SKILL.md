---
name: friction-review
description: Run periodic cross-session human-agent friction retrospectives with coding-tokens, classify and measure recurring incidents, route fixes by layer, and prune stale instructions. Use for scheduled or ad-hoc multi-session audits across teammates and coding agents. Skip for immediate single-session corrections (use improve-instructions) or direct product docs edits (use docs-authoring).
---

# Periodic Human-Agent Friction Review

Treat human-agent communication friction—across any teammate and any coding agent—as the primary loss function. Use this skill for periodic or ad-hoc multi-session retrospectives (default window: last 7 or 14 days) to surface repeated misunderstandings, corrections, and failed tool loops, route minimal durable fixes to the single owning layer, and prune stale or over-correcting rules. For immediate single-session corrections, use [improve-instructions](../improve-instructions/SKILL.md).

Never commit friction journals, retrospective diaries, or task-state markdown files to the repository. Keep measurement summaries in chat, durable rationale in `jj` commit messages, and unresolved tooling or code fixes in GitHub Issues (`gh`).

## 1. Pull Session History with `coding-tokens`

Query local session history via `coding-tokens` (`https://github.com/alikia2x/coding-tokens`) to locate recent and high-friction threads:

```bash
# 1. Rank sessions by request volume to spot high-friction threads
coding-tokens report --by session --project <path> --range <window> --sort requests --format json

# 2. List all sessions in the review window
coding-tokens sessions --project <path> --range <window> --format json

# 3. Search across sessions for correction cues or recurring errors
coding-tokens search <query> --project <path> --format json

# 4. Inspect conversation turns for misunderstandings and user corrections
coding-tokens show <id> --detail chat_compact --format json

# 5. Inspect failed tool loops (check exitCode and errorBadge)
coding-tokens show <id> --detail agent --format json
```

**Fallback when `coding-tokens` is not on `$PATH`**: Do not block the retrospective. Inspect available conversation transcripts and recent VCS history (`jj --no-pager log`) for repeated fixes, reverts, or instruction churn, complete what is observable, and point the user to install `coding-tokens` from GitHub Releases (`https://github.com/alikia2x/coding-tokens/releases`).

## 2. Classify Friction and Measure Per Run

Tag every confirmed friction incident with one primary category from this 5-category taxonomy:

| Category | Observable signals |
| :--- | :--- |
| `communication/abstraction` | Wrong detail level, buried conclusion, corporate/audit jargon, premature tuning constants, or dense unreadable prose |
| `mode/judgment` | Editing during read-only inquiry, guessing instead of researching, skipping human gates, or re-asking approved steps |
| `context/assumptions` | Missed workspace or bookmark state, stale docs, unverified claims, or contradicting settled ADRs (`decisions/0001`–`0016`) |
| `tooling/environment` | Repeated CLI, `BIOME_CONFIG_PATH`, `fanee`, DB `test:setup`, Docker Compose, or `jj` failures that code, schemas, or clearer errors could prevent |
| `orchestration/scope` | Unrequested scope creep, silent fallbacks, coordinator/subagent boundary violations, or split debug loops |

Include a compact in-chat measurement summary for every run:

- **Scope**: Time window and number of sessions scanned (noting fallback scope if `coding-tokens` was unavailable).
- **Incidents**: Count by category, split into **repeat** vs. **new**.
- **Before/after recurrence**: Compare against past `jj --no-pager log` instruction commits and GitHub Issues (`gh issue list`) to report which prior fixes eliminated friction and which recurring issues need a deeper fix or rule revision.

## 3. Route Fixes by Layer and Prune Stale Rules

Verify which instruction layers (root `AGENTS.md`, subproject `AGENTS.md`, `.agents/skills/`, or user-global rules) were active when each incident occurred. Require a real trigger before adding instruction lines (repeated across sessions, standing user preference, costly safety/data trap, or code/CLI drift).

Route every fix to the highest-leverage single owner in this strict priority order:

| Priority | Single owner | When to route here |
| :--- | :--- | :--- |
| 1 | Code, Zod/TS types, Biome rules, tests, scripts (or GitHub Issue via `gh`) | The mistake can be prevented deterministically; file a `gh` Issue if the code or tooling fix is outside the current task |
| 2 | `apps/docs/content/` | Human-facing specs, architecture/product decisions, references, or contributor guides drifted (no agent-only rules) |
| 3 | `.agents/skills/<name>/SKILL.md` | Multi-step task workflows, communication style, CLI/API procedures, or model-failure traps |
| 4 | Subproject `AGENTS.md`, then root `AGENTS.md` | Workspace-local rules go in that subproject's `AGENTS.md`; root `AGENTS.md` holds only repo-wide hard contracts, security, `jj`, and pointers |
| 5 | User-global rules | Cross-project personal tone or preferences only (always ask before editing) |

**Prune on every pass**: Before adding lines, look for rules to delete, merge, or tighten. Remove rules now enforced by code or Biome/TypeScript, outdated CLI/path notes, duplicate statements across layers, and over-correcting `Do not` patches that caused new friction (such as unnecessary hesitation or defensive refusals). Never stack overlapping `Do not` lines or copy CLI/doc tables into instructions.

## 4. Apply Edits, Verify, and Report

- Follow the writing standards in [improve-instructions](../improve-instructions/SKILL.md) when updating instruction files (plain tool-agnostic English, state when/what/why, pair prohibitions with short `Avoid` / `Prefer` examples, keep skill descriptions sharp with `Skip for...`).
- Ask before modifying user-global rules or deleting major shared policies unless the user already approved it.
- Whenever editing any page under `apps/docs/content/` marked `reviewed: true`, delete `reviewed: true` from its frontmatter.
- Check sibling `AGENTS.md` and `.agents/skills/` files for contradictions or duplicates, validate YAML frontmatter, confirm relative links resolve, and run `bun run --cwd apps/docs types:check && bun run --cwd apps/docs build && env -u BIOME_CONFIG_PATH bun run ci` if `apps/docs/` changed.
- Report the in-chat measurement summary, exact files changed, rules added or pruned, duplicate rules removed, and any GitHub Issues filed.
