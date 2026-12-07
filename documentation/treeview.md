# Treeview & UI components

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## UI Components

`src/components/ui/` contains shadcn-style components (Radix UI primitives + Tailwind). Custom additions:
- `treeview/` — file explorer tree with keyboard navigation and context menus
- `tag-input/` — multi-value tag input
- `reference-input.tsx` — cross-file reference picker
- `section.tsx` — collapsible section wrapper used in forms

## Treeview Architecture

The treeview deliberately breaks standard React patterns for fine-grained per-node render control. Understanding this is required to edit it correctly.

**Component hierarchy:**
```
Treeview.tsx (React.memo)
└── Tree.tsx → useTree() hook
    └── TreeContainer.tsx (react-window List — owns scrolling)
        └── TreeRow.tsx[] (virtualized rowComponent, index-keyed)
            └── TreeNode.tsx → NodeContextMenu
```

**Key files:**
- `src/components/ui/treeview/tree/controllers/tree-controller.ts` — central state: selected, expanded, focused, dragged, visible nodes
- `src/components/ui/treeview/tree/controllers/node-controller.ts` — per-node state and event handlers
- `src/components/ui/treeview/tree/hooks.ts` — `useTree()` and `useNode()` hooks
- `src/components/ui/treeview/tree/tree-container.tsx` — hosts the `List`, focus-scroll effect, drag auto-scroll, `TREE_ROW_HEIGHT`
- `src/components/ui/treeview/tree/tree-row.tsx` — react-window rowComponent (no own memo — the List memoizes it)
- `src/API/GUI-api/main-sidebar-api.ts` — global tree reference + `update_MAIN_SIDEBAR_EXPLORER_TREE()`

**Virtualization (react-window v2):** `TreeContainer` renders `tree.visibleNodes` through a react-window `List` (`rowComponent={TreeRow}`, fixed `TREE_ROW_HEIGHT = 24` — must match `h-6` in `tree-node.tsx`). The List's root div **is** the scroll container (`role="tree"` rides the prop spread; no Radix ScrollArea — global scrollbar CSS styles it). Consequences to respect when editing:
- **Off-screen rows are unmounted**, so a node's captured `setRenders` may belong to a dead fiber. Rows are also **index-keyed** — after any structural change `visibleNodes[index]` can be a different node. Both are handled by `rowProps={{ tree, epoch: tree.renders }}`: any tree-level `render()` changes `epoch`, which makes the List re-render **all mounted rows** (they re-read controller state at render time). Per-node `node.update()` still gives fine-grained repaints for mounted rows.
- **Focus/scroll-into-view** is container-driven: `addFocusedNode` bumps `focusEpoch` + `render()` (even when focus is unchanged, so repeated End/type-ahead re-scrolls); a `TreeContainer` effect calls `listRef.scrollToRow({index})`, and the row's own effect performs the DOM `.focus()` once mounted. Never rely on a row-level effect alone for anything that must act while the row is off-screen.
- **Drag auto-scroll:** a single `onDragOver` on the List root (row events bubble to it) runs a rAF loop when the pointer is within `DRAG_SCROLL_EDGE` (36px) of the viewport edge, speed scaling to `DRAG_SCROLL_MAX_SPEED` (14px/frame); a 400ms watchdog stops it when dragover events cease. Internal drags only (`tree.draggedNodes` non-empty).

**The controller pattern — how state and rendering work:**

All tree state lives in `TreeController` and `NodeController` class instances, not in React state. React is only used as a render trigger via a dummy counter:

```typescript
// hooks.ts — controller is created ONCE; empty deps are intentional
const tree = useMemo(() => new TreeController(data, renders, setRenders), []);

// tree-controller.ts — forces a React re-render by incrementing the counter
private render() { this.setRenders(++this.renders); }
```

Each `NodeController` holds its own `setRenders` so it can re-render only its own `TreeRow` without touching siblings.

**Rule:** Never add `useState` or `useReducer` inside treeview components for tree-level state. Add state to `TreeController` or `NodeController` and call `this.render()` or `node.render()` to propagate it.

**How external code updates the tree:**

The controller is stored in a module-level global in `main-sidebar-api.ts`:
```typescript
export const MAIN_SIDEBAR_EXPLORER_TREE: { tree?: TreeController } = {};
```
`update_MAIN_SIDEBAR_EXPLORER_TREE()` reads `projectAPI.projectStructure` from the Redux store and calls `tree.updateTreeData()` directly — React props are not involved. This is called from `project-api.ts` after any file/folder create or delete IPC call.

**Rule:** To push a structural update into the tree from outside React, call `update_MAIN_SIDEBAR_EXPLORER_TREE()` (or add a similar method to `TreeController` and call it through the global reference). Do not try to pass new props down.

**Adding new context menu items:**

Context menu commands are supplied as the `nodeContextCommands` prop (a function `(node: NodeController) => Commands`). The prop is stored on the controller instance (`tree.nodeContextCommands`) and called at render time in `NodeContextMenu`. Add new items inside the callback at the usage site — `main-sidebar-explorer.tsx` for the project tree.

**Git decorations (Explorer tree only):** `TreeController.gitDecorations` (`{ status: Map<id, GitFileStatus>, dirtyFolders: Set<id> }`, built by pure `tree/git-decorations.core.ts`; precedence conflicted > modified > staged > untracked) is set via `setGitDecorations()`, which does one tree `render()` and skips when unchanged. `NodeController.gitStatus` / `hasGitChanges` look it up by id at render time, so nodes rebuilt by `updateTreeData` need no re-push. `main-sidebar-api.ts` subscribes to the store and pushes `selectGitInfo` into the Explorer tree (and on tree creation); the Plugins/AI trees never get decorations. Rows expose `data-git-status` on the name and `data-git-dirty-folder` on the folder dot.

**Usage sites:**
- `src/components/main-sidebar/main-sidebar-explorer.tsx` — project file tree; double-click opens files, selection dispatches `activeContext`
- `src/components/main-sidebar/main-sidebar-plugins.tsx` — plugins tree (folders read-only)
- `src/components/ui/reference-input.tsx` — file picker dialog inside forms
