# Git Improvements — Implementation Plan

Status: **Phase 1 done** (`e301d74`). **Phase 2 done** (`b86529c`). **Phase 3 implemented (uncommitted).**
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

## 3. Phase 2 — model-aware history

Status: **done, GUI-verified (2026-12-06).** Phase 1 landed in `e301d74`.

### Execution order

```
Batch 1 (parallel) ──┬─ Task E  Structured field diff in History        [opus]
                     ├─ Task F  Blame (SOURCE gutter + FORM per field)   [opus]
                     └─ Task G  Tree git decorations + display names     [sonnet]
                          │ E reshapes the History pane toolbar/modes that H extends
Batch 2 (serial)   ── Task H  Preview at revision + Restore version     [opus]
```

**Why this order:** E, F and G touch disjoint files (ownership below), so they run in
parallel. H adds a "Preview" mode and a "Restore" button to the same History pane that E
restructures, so it waits for E.

**File ownership in Batch 1** (an agent must not edit another's files):
- **E:** `src/features/Editor/git-history/**`, new `src/lib/field-diff/**`.
- **F:** `electron/src/project/git.ts`, `git.core.ts` (+tests), `ipc-contract.ts`,
  `electron/src/project/index.ts`, `src/features/Editor/monaco-editor/**`,
  `src/features/Editor/editor-form/**`, `content-editor-menubar.tsx`, new
  `src/API/blame-api/**` (or similar) and `src/app/store.ts` (register a slice if needed),
  `src/API/editor-api/**` only if strictly needed.
- **G:** `src/components/ui/treeview/**`, `src/components/main-sidebar/**` /
  `src/features/MainSidebar/**` (explorer + repo panel), `src/API/git-api/git-api.selectors.ts`.
- **CLAUDE.md:** E edits only the HISTORY bullet in "Editor Modes"; F only "Git Info"
  (new bullet); G only "Treeview Architecture". Small targeted edits, re-read on conflict.

Shared rules from Phase 1 apply (core modules + tests, tsc/lint/test, no `npm run dev`,
no commits, Tailwind 3.3.6). GUI verification by the orchestrator after Batch 2.

### Task E — Structured field diff  *(Batch 1, opus)*

1. Pure `src/lib/field-diff/field-diff.core.ts` (+ test): `diffFields(oldData, newData,
   schema?)` → list of changes `{ path: (string|number)[]; label: string; kind:
   "added"|"removed"|"changed"; before?; after? }`. Arrays of objects are matched by a
   stable key (`name`/`id`/`general.name`, or the schema's natural key if one is
   identifiable) and fall back to index; reorders are reported once, not as N changes.
   Labels use JSON Schema `title`s along the path (e.g. "Columns › id › Data type"),
   falling back to the raw key. `$reference`/`$sub_reference` nodes shown as their id.
2. History pane gets a **Text / Fields** view switch (remembered in localStorage). Fields
   is offered only for object files (plugin schema available; see how `editor-form.tsx`
   / `src/features/Editor/utilities.ts` obtain the schema) and only when both sides parse;
   otherwise it falls back to Text with a short note.
3. Fields view: grouped by top-level section, coloured added/removed/changed rows,
   before → after values (long values truncated with full value in `title`), "No field
   changes" (e.g. comment-only edit). Works for commits and for "Uncommitted changes"
   (live content). Re-uses the sides/selection logic already in the pane.
4. Leave clean extension points for Task H (a view switch that can take a third mode,
   and a toolbar area for actions).

### Task F — Blame  *(Batch 1, opus)*

1. Reader `getFileBlame(folderPath, filePath): Promise<GitBlameLine[]>` using
   `git blame --porcelain` (parser pure in `git.core.ts`, tested), `GitBlameLine =
   { line; hash; author; date; summary }`. Blames the **working-tree file on disk**;
   uncommitted lines get the all-zero hash → shown as "Not committed". Same input
   validation / project-relative paths / error semantics as Phase 1.
2. A **Blame** toggle in the editor menubar (per file, only in a repo; off by default).
3. SOURCE: Monaco decorations — compact gutter/inline annotation per hunk (author ·
   relative date) and hover with hash + summary. Because blame reflects the file on disk,
   when the buffer is dirty, map lines through the edits or show blame as stale (dimmed
   + note) — pick the simpler correct option and document it.
4. FORM: per-field "last changed" — map each form field path to its YAML line range
   (pure helper using the `yaml` library's CST/`range`, tested) and show the most recent
   blame entry for that range as a subtle indicator next to the field label
   (`single-field-label.tsx`), with tooltip. Only when Blame is on.
5. Refetch on save and on git changes (`selectGitInfo`), race-guarded.

### Task G — Tree decorations + display names  *(Batch 1, sonnet)*

1. Project tree: colour file names by git status (modified, untracked, staged,
   conflicted; deleted files are not in the tree) and show a small dot on folders that
   contain changes. State goes through `TreeController`/`NodeController` per the
   treeview rules (no React state in tree components); update it from the git slice via
   the global tree reference when git info changes. Must stay cheap for large trees
   (precompute a Map id → status and a Set of dirty folder ids, pure + tested).
2. Repo panel changes list: show the model object's display name (from the project
   structure / object data already available, e.g. the node `name`) where it differs from
   the file name, file name as secondary text.

### Task H — Preview at revision + Restore version  *(Batch 2, opus)*

1. **Preview** mode in the History pane (third view after Text/Fields) for the selected
   revision: PRODUCT (render the active/first product against the old data via
   `resolveProductContext` + `window.project.renderProduct`), CANVAS (`*.can.md`: mermaid
   render through the shared `initMermaid`), DRAWIO (read-only drawio viewer of the old XML —
   reuse the `drawio://` bundle; must respect the overlay-cover rules in CLAUDE.md), MARKDOWN
   (markdown-it). Offered only when the file type has such a view. Refactor the existing
   renderers into content-driven pieces where needed rather than duplicating them.
2. **Restore this version** button for a selected commit: loads that revision's content
   into the editor as an unsaved edit (same pipeline as an external SOURCE edit, so FORM
   remounts via `formSync`, Monaco keeps its undo stack and the user can undo / save /
   discard). No repo writes. Confirm first if the editor has unsaved changes.

## 4. Phase 3 — write operations

Status: **implemented + GUI-verified (2026-12-06), uncommitted.** Phase 2 landed in `b86529c`.

The read-only reader (`git.ts`) stays read-only. All repository mutations live in a separate
`electron/src/project/git-write.ts` with their own IPC channels.

### Execution order

```
Batch 1 (serial)   ── Task I  git-write layer + GitInfo additions + Repo panel split  [opus]
                          │ defines the write IPC surface and the section files J/K own
Batch 2 (parallel) ──┬─ Task J  Staging UI + commit box (+ conflict "mark resolved")   [sonnet]
                     └─ Task K  Sync, branches, merge state, open-editor reload        [opus]
```

**Why:** I defines every IPC method and splits `main-sidebar-repo.tsx` into section
components so J and K edit disjoint files.

**Ownership in Batch 2:**
- **J:** `src/features/MainSidebar/repo/changes-section.tsx` (+ new files it needs under
  `repo/`, prefixed `changes-`/`commit-`), `src/API/git-api/git-write-api.ts` functions for
  stage/unstage/discard/commit (J creates the file; K adds its functions in a separate
  file `git-sync-api.ts`).
- **K:** `src/features/MainSidebar/repo/branch-section.tsx` (+ `repo/branch-*`/`sync-*`),
  `src/API/git-api/git-sync-api.ts`, `src/API/editor-api/**` (reload of open files),
  `src/features/Editor/editor-form/**` + `content-editor-menubar.tsx` (conflict guard).
- `main-sidebar-repo.tsx` after Task I is a thin shell — neither J nor K edits it unless
  strictly needed (report instead). CLAUDE.md: J edits only a "Staging & commit" bullet,
  K only a "Sync & branches" bullet, both inside "Git Info".

### Safety rules (all tasks)
- **Never run a mutating git command in this repository** (`/home/jan/Projects/ModelingTool/test`)
  or in `test_project/`. All real-git testing happens in throwaway repos under
  `/home/jan/.claude/jobs/e4feb226/tmp/` (bare repos as remotes for push/pull).
- Git runs **non-interactively**: `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`
  (unless the user's env already sets one), no editor (`-m` / `--no-edit`), a timeout on
  network ops. Credentials come from the user's credential helper / SSH agent only; the app
  never asks for or stores passwords.
- Destructive operations (discard, branch switch with changes) are confirmed in the UI and
  refused in main when preconditions fail; main never uses `--force`, `reset --hard`,
  `clean`, or `push --force`.
- Every write op ends with a `refreshGitInfo()` (the watcher would also catch it).

### Task I — git-write layer  *(Batch 1, opus)*

1. `git-write.ts` (+ pure `git-write.core.ts` with tests for arg building, error
   classification and validation). Methods (project-relative paths, validated like Phase 1):
   `stageFiles(folder, paths[])`, `unstageFiles(folder, paths[])` (works on unborn branch:
   `git rm --cached` fallback), `discardFiles(folder, paths[])` (tracked → restore from
   index/HEAD; untracked → delete file — the only file deletion, guarded to paths reported
   untracked by `git status`), `commit(folder, message, { all?: boolean })` (refuses empty
   message / nothing to commit), `fetch(folder)`, `pull(folder)` (`--ff` merge, never rebase
   implicitly; reports conflicts), `push(folder)` (sets upstream on first push of a branch
   with exactly one remote; refuses if behind), `listBranches(folder)`,
   `switchBranch(folder, name)` (refuses when the working tree has changes that would be
   overwritten — let git decide, surface its message), `createBranch(folder, name, { switch })`
   (validate with `git check-ref-format --branch`), `abortMerge(folder)`.
2. Result shape `GitWriteResult = { ok: true; summary?: string } | { ok: false; kind:
   "auth" | "conflict" | "rejected" | "nothing" | "dirty" | "network" | "invalid" | "error";
   message: string }` — expected failures are results, not throws; only programmer errors
   throw. Classifier is pure + tested against real git messages.
3. `GitInfo` gains `localBranches: string[]`, `mergeInProgress: boolean`, `upstreamGone`
   if cheap. Update `git.ts` reader + types.
4. IPC contract entries for all methods. Network ops get a timeout (e.g. 60 s) and run with the
   non-interactive env.
5. Split `src/features/MainSidebar/main-sidebar-repo.tsx` into `repo/branch-section.tsx`
   (branch line, ahead/behind, tracking, remotes), `repo/changes-section.tsx` (changes list)
   and the existing `repo/repo-commits.tsx`, leaving the panel file a thin shell. **No
   behaviour change** in the split.
6. Test every method against throwaway repos (incl. a bare remote, a conflicting pull,
   unborn branch, untracked discard, branch switch blocked by local changes).

### Task J — Staging and commit UI  *(Batch 2, sonnet)*

1. Row actions (hover, like "Show changes"): Stage (`+`) on modified/untracked/deleted,
   Unstage (`−`) on staged, Discard (`↺`) on modified/deleted/untracked — Discard always
   confirms (AlertDialog listing the file(s); untracked = "will be deleted"). Group header
   actions: Stage all / Unstage all / Discard all (confirm). Conflicted rows: "Mark resolved"
   (= stage) — disabled while the file still contains conflict markers (check the live
   editor content if open, else read the file).
2. Commit box at the top of Changes: message textarea (Ctrl/Cmd+Enter commits), button
   "Commit" (staged only) or "Commit all" when nothing is staged (`all: true`, tracked files
   only — say so in the tooltip). Before committing, if any open editor is dirty, ask:
   "Save all and commit / Commit without saving / Cancel" (save via `saveEditedFile`).
   Disabled with empty message or no changes; shows the error result inline; clears on success.
3. Pure helpers (button enablement, group actions → paths) in a `*.core.ts` + tests.

### Task K — Sync, branches, merge state, editor reload  *(Batch 2, opus)*

1. Branch section: Fetch / Pull / Push buttons next to ahead/behind (spinner while running,
   one op at a time, result → status panel; `auth`/`network` errors get a short hint about
   credential helper / SSH agent). Push disabled when nothing ahead; Pull disabled when
   nothing behind (after fetch).
2. Branch switcher: dropdown of `localBranches` + "Create branch…" (name input, validated,
   "switch to it" checkbox). Switching/pulling with dirty editors is refused with a prompt to
   save first.
3. **Open-editor reload:** after a successful pull / branch switch / discard (export a
   function J calls) / external change, re-read every open file that is not dirty from disk
   (content + mtime, FORM remount via `formSync`, Monaco keeps undo by applying as external
   edit); files that no longer exist are closed with a status message; dirty files are left
   alone and flagged. Pure decision helper + tests.
4. Merge in progress (`mergeInProgress`): banner in the Repo panel with conflicted count and
   "Abort merge" (confirm). Files containing conflict markers: FORM pane shows "This file
   has merge conflicts — resolve them in SOURCE" instead of the form (guard before YAML
   parse); the editor opens SOURCE for such files.

GUI verification by the orchestrator after Batch 2, against a throwaway repo with a bare remote.
