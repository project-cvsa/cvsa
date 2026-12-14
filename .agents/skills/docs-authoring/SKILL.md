---
name: docs-authoring
description: Guide for creating, organizing, updating, and reviewing Fumadocs documentation under `apps/docs/content/`, plus syncing confirmed engineering changes back into existing pages. Activate when drafting specs, plans, ideas, architecture or product decisions, glossary entries, external references, or updating documentation after code changes. Skip for agent-only instruction tuning (use improve-instructions) or periodic friction audits (use friction-review).
---

# Documentation Authoring (`apps/docs/content/`)

CVSA maintains one shared Fumadocs engineering and user knowledgebase under `apps/docs/content/` for open-source contributors and coding agents.

## 1. Read the Style Rules First

Read these owning rule pages before creating or editing documentation:

- [How We Docs](../../../apps/docs/content/engineering/how-we-docs/index.md)
- [Content types and information architecture](../../../apps/docs/content/engineering/how-we-docs/content-types.md)
- [Writing style and typography](../../../apps/docs/content/engineering/how-we-docs/style.md)
- [Context for coding agents](../../../apps/docs/content/engineering/how-we-docs/context-for-agents.md)

**Chat vs. docs bold lead-ins**: User-facing chat replies ([response-style](../response-style/SKILL.md)) use `- **标签**：...` for 3+ parallel points, whereas `apps/docs/content/` forbids bold summary lead-ins (`- **概括短语**：...`). Inside `apps/docs/content/`, use bold lead-ins only when defining named terms, config keys, CLI commands, or document types; write ordinary bullets as plain complete sentences.

## 2. How `apps/docs/content/` Is Organized

Top-level sections separate audience and lifecycle:

- **`(manual)/`**: Public user manual (`index.md`, `index.en.md`, `scope-of-inclusion.md`).
- **`engineering/`**: Repository layout (`repository.md`), setup guide (`guide.md`), architecture (`architecture.md`), documentation standards (`how-we-docs/`), practices (`practices/agent-collaboration.md`, `testing.md`, `ui-collaboration.md`, `style-guide.md`, `workflow.md`), interface specifications (`specs/`), and archived historical notes (`legacy/`).
- **`decisions/`**: Immutable, numbered engineering architecture decision records (`0001`–`0016` and `index.md`).
- **`products/`**: Product overview (`index.md`) and numbered product decisions (`decisions/0001`–`0003` and `decisions/index.md`).
- **`plans/`**: Active subsystem status and forward roadmaps (`project-status.md`, `crawler-and-discovery-roadmap.md`, `auth-and-web-roadmap.md`).
- **`references/`**: Verified external constraints (Bilibili APIs, TimescaleDB/Drizzle, OpenTelemetry/SigNoz, search/embedding, CI/CD and deployment).
- **`glossary/`**: Standalone domain terminology (`archive-and-catalog.md`, `crawler-and-tracking.md`).
- **`ideas/`**: Early exploratory thoughts (`status: draft`) kept separate from committed plans and decisions.

Every section opens with an `index.md` overview and declares sidebar navigation order in `meta.json`.

## 3. Frontmatter, `reviewed: true`, and Fumadocs Links

Keep frontmatter compatible with [apps/docs/source.config.ts](../../../apps/docs/source.config.ts):

- **Frontmatter fields**:
  - `title` (required): Clear page title.
  - `description` (optional, allowed by Fumadocs `pageSchema`): Concise summary of the page's scope.
  - `docType`: Pick one primary reader goal (`tutorial`, `how-to`, `reference`, `explanation`, or `plan`) so task steps, lookup contracts, and conceptual rationales stay separated.
  - `status`: Omit for active settled behavior or completed point-in-time analyses; use `draft` for exploratory or unapproved work, `planned` for committed designs not yet implemented, and `deprecated` when superseded (linking to its replacement).
  - `reviewed`: Human-only verification flag.
- **Using and stripping `reviewed: true`**:
  - Find human-verified style and accuracy examples via `rg -l "^reviewed:\s*true" apps/docs/content/`. Do not imitate unreviewed drafts.
  - `reviewed: true` means a human verified an earlier version—it is **not** an edit lock. Edit reviewed pages when fixing broken links, factual drift, or approved updates.
  - Never add `reviewed: true`, and **always delete `reviewed: true`** from frontmatter whenever you modify a marked page so a maintainer reviews the diff.
- **Fumadocs link and MDX syntax**:
  - Same-folder or child links: `./file.md` (with `.md` or `.mdx` extension).
  - Cross-section doc links: root-relative `/zh/...` or `/en/...` paths.
  - Repository source files outside `apps/docs/content/`: full GitHub `https://github.com/project-cvsa/cvsa/blob/main/<path>` URLs.
  - Update the owning `meta.json` whenever adding, renaming, or removing pages.
  - In `.mdx` files, wrap example placeholders like `` `/v2/song/:id` `` or `` `{id}` `` in inline code so MDX does not parse `{...}` as JSX.

## 4. Authoring, Single Source of Truth, and Approval Boundaries

- **Read the owning folder first**: Inspect existing pages and `meta.json` in the target section and update existing pages in place before creating new files.
- **Single source of truth and live code authority**: Put cross-boundary contracts in `engineering/specs/`, keep `glossary/` concise and consistent, and store shared tables on one page rather than duplicating them. Mark replaced specs `status: deprecated` and clear finished TODOs. Treat live code, schemas, and configs as authoritative over stale TODOs or legacy docs.
- **Separate facts, decisions, and open questions**: Record `*Recorded YYYY-MM-DD.*` or `*Updated YYYY-MM-DD.*` on time-sensitive pages. Distinguish maintainer decisions, verified facts, agent synthesis, and unresolved choices; isolate undecided questions under `## Open questions` rather than inventing decisions silently.
- **Update autonomously**: Confirmed implementation facts, updated paths or CLI commands, current module status, verified external constraints, and broken links (deleting `reviewed: true` if touched).
- **Confirm with maintainers first**: Altering settled architecture principles, project direction, technical specifications (`engineering/specs/`), roadmaps (`plans/`), or modifying/deprecating `decisions/` or `products/decisions/`.

## 5. Verification

After editing documentation, run:

```bash
bun run --cwd apps/docs types:check
bun run --cwd apps/docs build
env -u BIOME_CONFIG_PATH bun run ci
```

Always run `bun run --cwd apps/docs build` whenever adding or removing pages, changing routes or `meta.json`, or editing `apps/docs/` site code.
