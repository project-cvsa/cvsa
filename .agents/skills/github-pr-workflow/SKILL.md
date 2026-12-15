---
name: github-pr-workflow
description: Branching from main, Conventional Commits (<=72 chars), pre-PR verification, Pull Request formatting, and Squash & Merge output rules for project-cvsa/cvsa. Load whenever preparing, creating, updating, or summarizing a GitHub PR. Skip for purely local VCS commits with no GitHub PR or release step (use jujutsu-vcs).
---

# GitHub PR and Release Workflow

Follow [Workflow Standards](../../../apps/docs/content/engineering/practices/workflow.md) (`/zh/engineering/practices/workflow`). Activate [jujutsu-vcs](../jujutsu-vcs/SKILL.md) first whenever running `jj` commands (always pass `--no-pager`).

## 1. Branching and Commits

1. **Base branch**: Branch from `main`. Never push directly to `main`; maintainers merge Pull Requests via Squash & Merge.
2. **Branch / bookmark name**: `<type>/<developerName>-<issueID>-<name>` (omit `<issueID>` when there is no linked Issue—for example, `fix/jack-132-song-api` or `feat/alikia-crawler-invitation-deploy`).
3. **Commit format (Conventional Commits)**:
   - `<type>(<optional-scope>): <description>`
   - Allowed types: `feat`, `fix`, `update`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
   - Keep every subject line at or under **72 characters** with a single or minimal scope, no comma-separated scope lists, no laundry-list summaries, no trailing period, and no corporate buzzwords.
4. **Clean commit stack**: Before pushing, confirm zero empty or undescribed mutable commits (`jj --no-pager log -r 'mutable() & (empty() | description(exact:""))'`) and move the feature bookmark explicitly to `@` before `jj git push --bookmark <bookmark>`.

## 2. Pre-PR Verification

Run the exact CI-equivalent sequence locally before pushing or opening a PR (see [verify-and-test](../verify-and-test/SKILL.md)):

```bash
env -u BIOME_CONFIG_PATH bun run ci
bun run typecheck
bun run test
```

Running `bun run lint` alone is insufficient because `.github/workflows/ci.yml` enforces Biome formatting (`biome ci .`) and compile-time i18n checks (`fanee check --unused`). When touching builds, entrypoints, shared packages, `Dockerfile`, or `docker-compose.yml`, also run:

```bash
bunx --bun turbo build
docker compose config --quiet
```

Note on deploy impact: merging to `main` triggers `.github/workflows/deploy.yml`, where `apps/deploy/src/plan.ts` cascades `@cvsa/crawler` -> `@cvsa/backend` -> `@cvsa/web`, and builds all 4 services whenever `locale/` or root files (`package.json`, `bun.lock`, `turbo.json`, `Dockerfile`, `docker-compose.yml`) change.

## 3. PR Title, Description, and Approval

Confirm with the user before creating or modifying external GitHub PRs or Issues unless already requested.

1. **PR Title**: Conventional Commit format, at or under **72 characters**, summarizing the main change concisely.
2. **PR Description**: Must contain `## Changes` and `## Related` sections (optionally `## Summary`), stating concrete verified facts and linked Issues/PRs—no corporate buzzwords, no legalistic disclaimers, and no internal `jj` change IDs.

## 4. Mandatory Squash & Merge Response Output

Whenever opening or updating a PR, always include both of the following directly in your final response:

- **Squash & Merge commit title**: Conventional Commit format, strictly at or under **72 characters including `(#PR)`**.
- **Squash & Merge commit description**: Ready-to-paste concise summary of the merged changes and related Issue/PR references.
