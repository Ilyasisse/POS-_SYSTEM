# Project Agent Instructions

These instructions apply to every agent working anywhere in this repository.

## Branches and worktrees

- Do not perform agent work directly in the user's primary checkout.
- Before making changes, inspect `git status --short --branch` and `git worktree list --porcelain`. Preserve all existing user changes and unrelated worktrees.
- Create the task checkout inside this repository at `.codex/worktrees/<task-slug>`. Do not create project worktrees in AppData, a system temporary directory, the desktop, or another external path.
- From the repository root, use a command shaped like:

  ```powershell
  git worktree add ".codex/worktrees/<task-slug>" -b "<task-slug>" main
  ```

- Use a unique task slug and verify that neither the branch nor destination already exists before creating it.

## Worktree dependencies and environment

- Give every worktree its own physical `node_modules` directory by running `npm ci` inside that worktree.
- Never junction or symlink `node_modules` from another checkout. Turbopack rejects dependency links that resolve outside the active project root.
- Give every worktree its own ignored `.env` file when the application requires one. Copy it from an authorized local source without displaying secrets, and never commit `.env` contents.
- Keep generated dependencies, `.next`, logs, caches, and other ignored runtime artifacts out of Git.

## Finishing and removing worktrees

- Confirm the task branch is committed and merged before cleanup. Use `git merge-base --is-ancestor <branch> <target>` when appropriate.
- Remove a live worktree with `git worktree remove ".codex/worktrees/<task-slug>"`. Do not manually delete its directory in File Explorer or with filesystem removal commands.
- After removal, run `git worktree prune --dry-run --verbose`, inspect the proposed cleanup, and then run `git worktree prune --verbose` if it is safe.
- Delete the local branch with `git branch -d <task-slug>` only after it is merged.
- Delete the remote branch only after its pull request is merged and the user wants it removed, then run `git fetch --prune`.
- Never use `git branch -D`, force-remove a worktree, delete Git metadata manually, or discard uncommitted changes without explicit user approval.

## Safety checks

- Treat the primary checkout and every other registered worktree as user-owned state.
- Do not stage, commit, move, or modify unrelated files.
- Before finishing, verify `git status`, `git diff --check`, and `git worktree list` so the task contains only intended changes and no stale registrations.

## User feedback

- Use the global toast API in `src/components/ui/toast.tsx` for transient action results and route status messages.
- Success toasts dismiss automatically. Error and warning toasts stay visible until the user dismisses them.
- Keep field validation beside the affected field and keep persistent operational state in the page. Do not replace either with a toast.
- Give actionable warnings a concise resolution action when there is a clear next step.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
