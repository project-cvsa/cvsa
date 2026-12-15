# Documentation Rules (`apps/docs`)

Owns the Fumadocs + Next.js documentation site (`content/`, `app/`, `source.config.ts`, `lib/`) covering the manual, engineering docs, plans, ADRs, product decisions, references, glossary, and ideas.

Load `docs-authoring` and read [How We Docs](content/engineering/how-we-docs/index.md), [Context for Agents](content/engineering/how-we-docs/context-for-agents.md), and [Style](content/engineering/how-we-docs/style.md) before creating or editing pages.

## Boundaries & Invariants

- **Audience & decision boundary**: Write for external contributors and coding agents without corporate or internal-chat framing. Confirm before altering settled conclusions in `decisions/`, `products/decisions/`, `specs/`, or `plans/`.
- **Frontmatter & review marker**: Keep frontmatter compatible with `source.config.ts` (`title`, optional `description`, `docType`, `status`) and include `Recorded YYYY-MM-DD` on dated records. Never add `reviewed: true`, and always remove `reviewed: true` whenever editing a marked page.
- **Navigation & Fumadocs links**: Update the owning folder's `meta.json` when adding pages or sections. Use `./file.md` for same-folder links, `/zh/...` or `/en/...` for cross-section links, and GitHub `blob/main/...` URLs for repo files outside `apps/docs/content/`.

## Verification

```bash
bun run --cwd apps/docs types:check
bun run --cwd apps/docs build
bun run ci
```
