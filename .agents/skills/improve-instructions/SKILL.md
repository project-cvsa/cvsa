---
name: improve-instructions
description: Distill an immediate single-session correction, misunderstanding, or trap into a minimal durable fix in AGENTS.md, subproject AGENTS.md, .agents/skills/, or routed to code, docs, or GitHub Issues. Use right after a user correction or costly mistake in the current session. Skip for periodic cross-session friction retrospectives (use friction-review), direct product docs edits (use docs-authoring), or routine feature work.
---

# Immediate Instruction Distillation

Use this skill in the current session right after a user correction, misunderstanding, repeated retry, or costly safety/data trap. Turn the concrete root cause into a minimal, durable fix in the single owning layer without bloating instructions. For periodic cross-session friction retrospectives across teammates and coding agents, use [friction-review](../friction-review/SKILL.md).

Never commit friction journals, retrospective diaries, or task-state markdown files to the repository. Record durable rationale in `jj` commit messages and unresolved tooling or code fixes in GitHub Issues (`gh`).

## 1. Re-Deliver Immediately When a Reply Was Flawed

If the correction flagged a flawed reply or deliverable in the current session, infer the real intent, apply any needed rule fix, and immediately re-deliver the corrected output instead of sending an empty acknowledgement.

## 2. Verify Active Layers and Trigger

Inspect the current conversation and active instruction layers (root `AGENTS.md`, subproject `AGENTS.md`, `.agents/skills/`, or user-global rules) to determine whether a rule was missing, buried, contradicted, or ignored. Before adding any instruction line, confirm one of four real triggers:

- Repeated mistake (happened at least twice)
- Standing user preference
- Costly safety, security, or data trap
- Code, CLI, or workflow drift

Skip instruction edits for isolated one-off slips.

## 3. Route to One Owner and Prune

Route every fix to the highest-leverage single owner in this strict priority order:

| Priority | Single owner | When to route here |
| :--- | :--- | :--- |
| 1 | Code, Zod/TS types, Biome rules, tests, scripts (or GitHub Issue via `gh`) | The mistake can be prevented deterministically; file a `gh` Issue if the code or tooling fix is outside the current task |
| 2 | `apps/docs/content/` | Human-facing specs, architecture/product decisions, references, or contributor guides drifted (no agent-only rules) |
| 3 | `.agents/skills/<name>/SKILL.md` | Multi-step task workflows, communication style, CLI/API procedures, or model-failure traps |
| 4 | Subproject `AGENTS.md`, then root `AGENTS.md` | Workspace-local rules go in that subproject's `AGENTS.md`; root `AGENTS.md` holds only repo-wide hard contracts, security, `jj`, and pointers |
| 5 | User-global rules | Cross-project personal tone or preferences only (always ask before editing) |

**Prune instead of stacking**: Look for stale, duplicate, code-enforced, or over-correcting rules to tighten or delete before adding new lines. Never stack overlapping `Do not` lines or copy CLI/doc tables into instructions.

## 4. Write Clear, Tool-Agnostic Instructions

- **State when, what, and why**: Tell the agent when a rule applies, what action to take, and why it matters.
- **Keep language plain**: Use direct English engineering prose without buzzwords or invented labels.
- **Pair prohibitions with examples**: When forbidding a recurring mistake, add a short same-scenario `Avoid` / `Prefer` pair showing what good looks like.
- **Keep skill descriptions sharp**: State what the skill does, when to load it, and `Skip for...` when sibling skills overlap.
- **Stay tool-agnostic**: Never hardcode client-specific config paths or model names in repository instructions.

## 5. Verify and Report

- Ask before modifying user-global rules or deleting major shared policies unless the user already asked for it.
- Whenever editing any existing page under `apps/docs/content/` marked `reviewed: true`, delete `reviewed: true` from its frontmatter so a maintainer reviews the diff.
- Check sibling `AGENTS.md` and `.agents/skills/` files for contradictions or duplicates, validate YAML frontmatter, and verify all relative links and referenced file paths resolve on disk. (Biome does not lint or format Markdown files.)
- If any file under `apps/docs/` changed, run `bun run --cwd apps/docs types:check && bun run --cwd apps/docs build && env -u BIOME_CONFIG_PATH bun run ci`.
- Report exact files changed, rules added or pruned, duplicate rules removed, and any GitHub Issues filed.
