---
name: jujutsu-vcs
description: Inspect VCS status, prepare and split commits, organize commit history, rebase, manage bookmarks branched from main, coordinate parallel workspaces, and recover history with Jujutsu (jj). Always activate FIRST on any VCS operation. Never run raw git mutation commands; stay read-only on status or review requests.
---

# Jujutsu (`jj`) Workflow

Use `jj --no-pager` for every VCS command in `.jj` repositories. Never run raw `git` mutation commands (`commit`, `checkout`, `reset`, `push`, `rebase`, `merge`), and pass `--git`, `--stat`, or `-s` on `diff` and `show` to prevent pager or GUI hangs. Never pass `--ignore-immutable` without explicit user approval.

Because `.jj/` is gitignored, check availability by running `jj --no-pager status` rather than listing directory entries.

## 1. Safety Rules

- **Read-only requests**: For status checks, worktree reviews, or merge judgments, run only read-only commands (`status`, `log`, `diff --stat`, `show --stat`, `jj git fetch`; delegate line-by-line `diff --git` review to a read-only subagent when called from the coordinator). Do not run `new`, `commit`, `describe`, `rebase`, `squash`, `abandon`, or `push`.
- **Unrelated dirty files**: Treat existing working-tree changes as authoritative; never commit, edit, or revert unrelated user changes without asking. Run `jj --no-pager new` before starting unrelated edits so separate work never mixes.
- **Stop immediately if questioned**: If the user questions any VCS action, stop all VCS writes immediately—never run `jj undo` or `jj abandon` silently—and report `jj --no-pager status`.
- **Primary repo**: Work in the primary `jj` checkout, not stale `git worktree` checkouts.

## 2. Preparing `@`, Branching from `main`, and Commit Format

CVSA **never pushes directly to `main`**. All work branches from `main` via a named bookmark and merges through a Pull Request ([github-pr-workflow](../github-pr-workflow/SKILL.md)).

Always check `@` before editing files:

```bash
jj --no-pager log --no-graph -r @ -T 'empty ++ " " ++ description.first_line() ++ "\n"'
```

- **If `@` is empty**: Describe it in place with `jj describe -m "<type>(<scope>): <subject>"` (unless already described for this task). Do not stack `jj new` on top of an empty `@`.
- **If `@` already has changes**: Start a new change with `jj new -m "<type>(<scope>): <subject>"` (or `jj new main -m "..."` when starting a fresh branch from `main`).
- **Keep `@` as the non-empty tip**: Work directly in your described `@` rather than running `jj commit` (which creates a trailing empty `@`). If a trailing empty `@` exists, run `jj edit @-` or `jj abandon @` first.
- **Split mixed work**: Split unrelated changes into separate logical commits with `jj split -m "<msg>" <path1> <path2>` (listed paths stay in the older commit; remaining changes move to the newer commit).
- **Conventional Commits (`<= 72` chars)**:
  - Format: `<type>(<optional-scope>): <description>`
  - Allowed types: `feat`, `fix`, `update`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
  - Keep subject lines at or under **72 characters** with a single or minimal scope, no trailing period, and no corporate buzzwords.
- **Bookmarks and pushing**: Name bookmarks `<type>/<developerName>-<issueID>-<name>` (for example, `fix/jack-132-song-api` or `feat/alikia-crawler-invitation-deploy`). Bookmarks do not move automatically on new commits—update and push the feature bookmark explicitly:

```bash
jj bookmark create <bookmark> -r @          # first time
jj bookmark move <bookmark> --to @          # after adding commits
jj git push --bookmark <bookmark>
```

- **Pre-push mutable-commit hygiene**: Before finishing or pushing, verify there are zero empty or undescribed mutable commits:

```bash
jj --no-pager log -r 'mutable() & (empty() | description(exact:""))'
```

## 3. Shared Workspaces vs. Parallel Workspaces

- **Shared workspace (coordinator boundary)**: Only the coordinator runs `jj` commands. Prepare `@` before dispatching writers; after writers exit, inspect lightweight metadata (`jj --no-pager status`, `jj --no-pager log -r 'main..@'`, `jj --no-pager diff --stat`), delegate any line-by-line `diff --git` review to a read-only subagent, split mixed changes, and verify commit hygiene.
- **Parallel workspaces (`jj workspace add`)**: Use isolated workspaces when concurrent workers need overlapping file edits, isolated builds, or separate commits:

```bash
jj workspace add <workspace_dir> --name <ws_name> -m "<type>(<scope>): <subject>"
```

  - New workspaces do **not** include gitignored `node_modules/`, `.env` / `.env.test` files, or `.turbo/` caches; bootstrap dependencies and test env templates inside the new workspace before running builds or tests.
  - Inspect workspace commits from the primary repository (`jj --no-pager workspace list`, `jj --no-pager show --stat -r <ws_name>@`; delegate line-by-line diff review to a read-only subagent), then integrate via `jj rebase -s <ws_root> -o <target>` or `jj squash --from <ws_name>@ --into <target>` and re-verify via a subagent in the primary workspace.
  - Clean up after integration:

```bash
jj workspace forget <ws_name>
rm -rf <workspace_dir>
jj --no-pager log -r 'mutable() & (empty() | description(exact:""))'
```

## 4. Preserving Timestamps and Recovering History

- **Preserve timestamps when rebasing stacks**: `jj` updates committer timestamps on every rewrite, and rewriting an ancestor also rewrites its descendants. To preserve individual timestamps across `x::y`:
  1. Record original timestamps from oldest ancestor to newest descendant (`--reversed`; or pass `--at-op=<op_id>` from `jj op log` if already rebased):

```bash
jj --no-pager log --reversed --no-graph -r 'x::y' \
  -T 'change_id.shortest(8) ++ " " ++ committer.timestamp().format("%Y-%m-%dT%H:%M:%S%:z") ++ "\n"'
```

  2. Run the rebase (e.g., `jj rebase -s x -o main`).
  3. Replay each saved RFC 3339 timestamp in topological order from oldest ancestor to newest descendant:

```bash
JJ_TIMESTAMP="<ts>" jj metaedit --force-rewrite -r <change_id>
```

- **Recovering prior state**: Inspect `jj --no-pager op log --limit 10` and `jj --no-pager op diff --from <op1> --to <op2>`. Use `--at-op=<op_id>` to read historical state safely, and run `jj op restore <op_id>` only when approved by the user.

## 5. Quick Revsets and Filesets Reference

- **Revsets**: `@` (working copy), `@-` (parent), `main..@` (commits on current stack since `main`), `x::y` (inclusive range from `x` to `y`), `mutable()`, `empty()`, `description(exact:"")`.
- **Filesets**: Quote expressions containing `~`, `&`, `|`, or globs—e.g. `jj --no-pager diff --git '~*.lock'`, `file:path`, `glob:**/*.ts`, `root:apps/crawler`.
- **Common read-only commands**: `jj --no-pager status`, `jj --no-pager log --limit 10`, `jj --no-pager diff --stat`, `jj --no-pager show --stat -r <rev>`, `jj --no-pager bookmark list`, `jj --no-pager git fetch`.
