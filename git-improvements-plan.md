# Git Improvements — Implementation Plan

Status: **Phase 1 implemented + GUI-verified (2026-12-06), uncommitted.** Phases 2–3 are backlog.
Scope of this document: the file **History** view (`src/features/Editor/git-history/`) and
the **Repo** sidebar panel (`src/features/MainSidebar/main-sidebar-repo.tsx`).

Guiding constraint for Phase 1: git access stays **read-only**. `electron/src/project/git.ts`
is a "dumb reader" (see CLAUDE.md → *Git Info*); nothing in Phase 1 mutates the repository.
Write operations are Phase 3 and will live in a separate module.

---

## 1. Current state (verified 2026-12-06)

| Area | What exists | Gaps |
|---|---|---|
| `git.ts` | `getGitInfo` (status, 20 commits, remotes), `getFileGitHistory` (50 commits, no `--follow`), `getFileGitDiff` (`git show -p`) | No file-at-revision read, no per-commit file list, no paging, rename history lost. Status paths are **repo-root relative**, which breaks file ids when the project folder is a *subfolder* of the repo. |
| History view | Commit list + raw patch in Monaco with `language: "diff"` | Monaco ships **no** `diff` language → uncolored text. No working-tree entry. List never refreshes after save / external commit. |
| Repo panel | Branch, ahead/behind, changes grouped by status→folder (click opens file), 20 commits (inert), remotes | Commits not clickable, no diff from a changed file, no paging/filter, raw ISO dates. |
| Refresh | `refreshGitInfo()` called after app actions (save/create/delete/move) + manual button | No watcher: external commits/checkouts/pulls are invisible until manual refresh. |
| IPC | `ipc-contract.ts` is **invoke-only** (`METHOD_CHANNELS`) | No main→renderer push-event mechanism exists yet. |

---

## 2. Phase 1 — read-only diffs, navigation and auto-refresh

### Execution order

```
Batch 1 (serial)   ── Task A  git readers (main process)            [sonnet]
                          │ defines the IPC surface B, C, D build on
Batch 2 (parallel) ──┬─ Task B  .git watcher + auto-refresh         [sonnet]
                     └─ Task C  History view: diff editor, worktree  [opus]
                          │ C defines openFileHistory() used by D
Batch 3 (serial)   ── Task D  Repo panel: clickable commits/changes [sonnet]
```

**Why this order:**
- A is the foundation (new IPC methods + types); everything else consumes it → must go first.
- B and C touch **disjoint files** (B: `electron/main`, `ipc-contract` events, preload,
  `src/API/git-api/`; C: `src/features/Editor/git-history/`, `src/API/editor-api/`), so they
  can run in parallel. B must not touch `src/API/editor-api/` or `src/features/Editor/`;
  C must not touch `electron/` or `src/API/git-api/`.
- D depends on C's `openFileHistory()` API and on C's shared `relativeDate` helper, so it
  runs after C.

### Shared rules for every task
- Pure logic goes in a dependency-free `*.core.ts` with a `*.core.test.ts` next to it
  (CLAUDE.md convention).
- Verify with `npx tsc --noEmit -p .`, `npm run lint` (zero warnings), `npm test`. During
  parallel batches, fix only errors in your own files and report any others.
- Do **not** launch the GUI (`npm run dev`) — parallel agents would fight over port 5173.
  GUI verification happens after Batch 3.
- Do **not** commit. Leave changes in the working tree.
- Tailwind is 3.3.6: no `size-*` utilities, use `h-… w-…` pairs.
- Update CLAUDE.md's *Git Info* section (and *Editor Modes* where relevant) for what you change.

---

### Task A — Git readers in the main process  *(Batch 1, sonnet)*

Files: `electron/src/project/git.ts`, new `electron/src/project/git.core.ts` (+ test),
`ipc-contract.ts`, `index.ts`.

1. **Project-relative paths.** Compute the project's prefix inside the repo once per call
   (`git rev-parse --show-prefix`). All paths returned to the renderer (status lists,
   per-commit files, history paths) must be **project-relative** (= file ids); entries
   outside the project folder are dropped. Pure helper `toProjectRelative(prefix, repoPath)`
   in `git.core.ts`.
2. **History with renames.** `getFileGitHistory` uses `--follow` and returns, per commit,
   `path` (file path at that commit) and `oldPath?` (set on the commit that renamed it).
   Extend `GitCommit` with optional `path?: string; oldPath?: string`. Parse with a custom
   NUL-separated `--format` + `--name-status` via `git.raw`; the parser is pure in
   `git.core.ts`.
3. **`getFileAtRevision(folderPath, filePath, rev): Promise<string | null>`** — file content
   at a revision via `git show <rev>:./<filePath>` (the `./` makes it cwd-relative, so it
   works when the project is a repo subfolder). Returns `null` when the path does not exist
   at that revision (added/deleted, or `<hash>^` of the root commit).
4. **`getCommitFiles(folderPath, hash): Promise<GitCommitFile[]>`** —
   `git show --format= --name-status -M --relative <hash>`;
   `GitCommitFile = { status: "A"|"M"|"D"|"R"|"C"|"T"; path: string; oldPath?: string }`.
   Works for the root commit.
5. **`getCommitLog(folderPath, skip, maxCount): Promise<GitCommit[]>`** — paged project log
   (`-- .` so it is scoped to the project folder). Unborn branch → `[]`.
6. **Input hardening.** Reject a `rev`/`hash` not matching
   `/^(HEAD|[0-9a-f]{4,40})(\^)?$/` and a `filePath` that is absolute, contains `..`
   segments or starts with `-` — prevents git option injection. Pure validator + tests.
7. **No index writes from reads.** Run git with `GIT_OPTIONAL_LOCKS=0` (simple-git `env`) so
   `git status` does not refresh/rewrite `.git/index` — otherwise Task B's watcher would see
   our own reads and loop.
8. Keep `getFileGitDiff` for now (Task C decides whether to remove it).
9. Same error semantics as today: not-a-repo → empty result; real failures re-thrown.

### Task B — `.git` watcher and auto-refresh  *(Batch 2, sonnet)*

Files: new `electron/src/project/git-watcher.ts` (+ pure `git-watcher.core.ts` + test for
event filtering), `electron/main.ts`/`index.ts` wiring, `ipc-contract.ts`,
`electron/src/context-bridges/index.ts`, `src/index.d.ts`, `src/API/git-api/git-api.ts`,
`src/features/MainSidebar/main-sidebar-repo.tsx` (effect only).

1. **Push-event channel.** Add an `EVENT_CHANNELS` map to `ipc-contract.ts` (separate from
   `METHOD_CHANNELS`) and expose `window.project.onGitChanged(cb): () => void` from the
   preload (`ipcRenderer.on` + returns an unsubscribe). Typed in `src/index.d.ts`.
2. **Watcher.** Invoke methods `watchGitRepo(folderPath)` / `unwatchGitRepo()`. Resolve
   the real git dirs with `git rev-parse --absolute-git-dir --git-common-dir` (handles
   worktrees/submodules where `.git` is a file). Watch the git dir non-recursively
   (`HEAD`, `index`, `packed-refs`, `FETCH_HEAD`, `MERGE_HEAD`, …) and `refs/` recursively.
   Ignore `*.lock` and `objects/`. Debounce 300 ms, then `webContents.send`. One watcher
   per `webContents`; replaced on re-watch, closed on unwatch and on `webContents`
   `destroyed`. Watch errors are logged, never crash main.
3. **Renderer.** The Repo panel's existing `useEffect([projectFolder])` (the single fetch
   owner) also starts/stops the watcher and subscribes to `onGitChanged` → `refreshGitInfo()`.
   Also refresh on window `focus` (throttled ~2 s): working-tree edits made by other tools
   do not touch `.git`.
4. **Coalesce refreshes.** `refreshGitInfo()` keeps at most one request in flight plus one
   pending re-run (bursts of saves/events → ≤2 IPC calls). Keep the stale-folder guard.
5. **Keep** the existing `refreshGitInfo()` calls after app actions — editing a file does
   not change `.git`, so the watcher alone would miss it.

### Task C — History view: real diff editor, working tree, refresh  *(Batch 2, opus)*

Files: `src/features/Editor/git-history/*`, `src/API/editor-api/editor-api.ts`,
`editor-api.slice.ts`, new `src/lib/relative-date.core.ts` (+ test),
new `src/features/Editor/git-history/git-history.core.ts` (+ test).

1. **Diff editor.** Replace the patch view with `monaco.editor.createDiffEditor`
   (both sides read-only), original = `getFileAtRevision(<parent>)`, modified =
   `getFileAtRevision(<hash>)` (`null` → empty side). Language from the file name
   (`yaml`, `xml` for `.drawio`, `markdown`, `sql`, …; pure helper). Toolbar toggle
   side-by-side ↔ inline (`renderSideBySide`), remembered in `localStorage`. Theme via the
   MutationObserver pattern, live font size. Dispose old models on every switch (no leaks).
2. **Renames.** Original side uses the parent path: `commit.oldPath ?? commit.path ?? fileId`;
   modified side uses `commit.path ?? fileId`.
3. **"Working tree" entry** pinned at the top: original = `HEAD` content, modified = the
   **live** `EditedFile.content` (includes unsaved SOURCE/FORM edits, since FORM→SOURCE sync
   keeps `content` current). Shown when the live content differs from HEAD (or the file is
   untracked/new → original empty); labelled "Uncommitted changes" (+ "unsaved" when
   `isDirty`). Default selection when present, else newest commit.
4. **Selection state + public API.** Add `EditedFile.historySelection?: "WORKTREE" | string`
   with a slice action, and export from `editor-api.ts`:
   `openFileHistory(fileId: string, selection: "WORKTREE" | string): Promise<void>` —
   opens the file (`openFileById`), ensures the `HISTORY` view is active (without toggling it
   off if already shown) and sets the selection. A hash not in the loaded list is still
   diffed (path = fileId). **Task D calls this.**
5. **Refresh.** Re-fetch the history when `selectGitInfo` changes (saves, Task B's watcher);
   keep the current selection if it still exists.
6. Move `relativeDate` to `src/lib/relative-date.core.ts` (tests with an injected `now`).
7. Remove `getFileGitDiff` from `git.ts`/contract if nothing uses it anymore.

### Task D — Repo panel: clickable commits and changes  *(Batch 3, sonnet)*

Files: `src/features/MainSidebar/main-sidebar-repo.tsx` (split into sub-components under
`src/features/MainSidebar/repo/` if it grows), possibly a small pure helper + test.

1. **Changed files.** Click keeps opening the file; add a hover action button
   ("Show changes", lucide `GitCompare`) → `openFileHistory(id, "WORKTREE")`. Deleted files
   stay inert (not openable).
2. **Commits.** Rows become expandable; on first expand lazily load `getCommitFiles(hash)`
   (cached per hash, loading/error states). File rows: status letter (A/M/D/R coloured),
   icon, name, folder hint. Click → `openFileHistory(path, hash)` when the path exists in
   the current project structure; otherwise disabled with a tooltip.
3. **Dates** via `relativeDate` (absolute date in `title`).
4. **Paging.** "Load more" appends pages from `getCommitLog(skip, 20)`; extra pages reset
   when the project or the head commit changes.
5. **Filter box** for commits (message/author/hash, client-side over loaded commits).

---

## 3. Phase 2 — model-aware history (backlog)

- **Structured form diff:** parse both YAML versions and show field-level changes
  ("`general.name`: CUSTOMER → CUSTOMERS", "column `id` added"). Pure `*.core.ts`.
- **Preview at revision:** render CANVAS / PRODUCT / DRAWIO for a historical version.
- **Restore version:** load an old version into the editor as an unsaved edit (no repo write).
- **Blame:** Monaco gutter/hover in SOURCE; per-field in FORM.
- **Git decorations in the project tree** (colour modified/untracked/conflicted, dot on
  folders containing changes) via `TreeController` state.
- Changes list shows model object display names.

## 4. Phase 3 — write operations (backlog, needs an explicit decision)

Separate `git-write.ts` + channels; the reader stays read-only.
Stage/unstage/discard (confirm) → commit box (save dirty editors first) →
fetch/pull/push (system credential helper / SSH agent, errors to status panel) →
branch switch/create (refuse with dirty editors) → conflict handling (SOURCE only).
