import { useState } from "react";
import { store } from "@/app/store";
import { saveEditedFile } from "@/API/editor-api/editor-api";
import { commitChanges } from "@/API/git-api/git-write-api";
import { refreshGitInfo } from "@/API/git-api/git-api";
import { selectGitInfo } from "@/API/git-api/git-api.selectors";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAppSelector } from "@/hooks/hooks";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { GitInfo } from "electron/src/project";
import { commitEnablement } from "./changes-actions.core";

/**
 * Dirty open editors whose save can affect the commit: files that exist on
 * disk (not `isNew`) and are tracked (not in `untracked`). Saving anything
 * else can't feed "Commit all" and would only write files the commit ignores.
 * Shared by the enablement count and the "save first?" prompt.
 */
const committableDirtyIds = (
  ids: readonly string[],
  untracked: ReadonlySet<string>,
): string[] => ids.filter((id) => id !== "" && !untracked.has(id));

const dirtyExistingIds = (): string[] =>
  store
    .getState()
    .editorAPI.editors.flatMap((ed) =>
      ed.editedFiles.filter((f) => f.isDirty && !f.isNew).map((f) => f.id),
    );

/** Commit message box + button at the top of the Changes section. */
export function CommitBox({
  info,
  busy,
  setBusy,
}: {
  info: GitInfo;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dirtyPrompt, setDirtyPrompt] = useState<string[] | null>(null);

  const dirtyIds = useAppSelector(
    (state) =>
      state.editorAPI.editors
        .flatMap((ed) =>
          ed.editedFiles.filter((f) => f.isDirty && !f.isNew).map((f) => f.id),
        )
        .join("\0"),
  );
  const untracked = new Set(info.not_added);
  const dirtyEditorCount = committableDirtyIds(dirtyIds.split("\0"), untracked).length;

  const enablementFor = (gi: GitInfo, dirtyCount: number) =>
    commitEnablement({
      message,
      stagedCount: gi.staged.length,
      trackedUnstagedCount: gi.modified.length + gi.deleted.length,
      conflictedCount: gi.conflicted.length + gi.conflictedOutside.length,
      busy,
      mergeInProgress: gi.mergeInProgress,
      dirtyEditorCount: dirtyCount,
    });
  const enable = enablementFor(info, dirtyEditorCount);

  const doCommit = async (saveFirst: string[]) => {
    setBusy(true);
    setError(null);
    try {
      for (const id of saveFirst) {
        if (!(await saveEditedFile(id))) {
          setError(`Could not save ${id}; commit cancelled.`);
          return;
        }
      }
      // Decide staged vs all from a fresh read, not the render that opened
      // the dialog: the index may have changed meanwhile (staged from the
      // tree or the CLI), and "all" would sweep in unstaged tracked changes.
      // Goes through the coalesced slice refresh (single fetch owner); on a
      // failed read the slice keeps the last info. Main re-checks conflicts
      // itself, this only avoids a pointless round-trip.
      await refreshGitInfo();
      const fresh = selectGitInfo(store.getState()) ?? info;
      const freshEnable = enablementFor(fresh, 0);
      if (fresh.conflicted.length + fresh.conflictedOutside.length > 0) {
        setError(freshEnable.reason ?? "Resolve conflicted files first");
        return;
      }
      const result = await commitChanges(message, freshEnable.mode === "all");
      if (result.ok) setMessage("");
      else setError(result.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (enable.disabled) return;
    const dirty = committableDirtyIds(dirtyExistingIds(), untracked);
    if (dirty.length > 0) setDirtyPrompt(dirty);
    else void doCommit([]);
  };

  const button = (
    <Button
      size="sm"
      className="w-full h-7"
      disabled={enable.disabled}
      onClick={submit}
    >
      {enable.label}
    </Button>
  );

  return (
    <div className="px-2 mb-2 flex flex-col gap-1.5">
      <Textarea
        aria-label="Commit message"
        placeholder="Commit message (Ctrl+Enter to commit)"
        value={message}
        disabled={busy}
        rows={2}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        className="min-h-[48px] px-2 py-1 text-sm md:text-sm resize-y"
      />
      {enable.mode === "all" && !enable.disabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <div>{button}</div>
          </TooltipTrigger>
          <TooltipContent>
            Nothing is staged: commits all changes to tracked files (tracked
            files only; untracked files are not included)
          </TooltipContent>
        </Tooltip>
      ) : (
        <div title={enable.reason ?? undefined}>{button}</div>
      )}
      {error && (
        <div
          role="alert"
          className="text-xs text-destructive whitespace-pre-line break-words"
        >
          {error}
        </div>
      )}
      <Dialog
        open={dirtyPrompt !== null}
        onOpenChange={(o) => !o && setDirtyPrompt(null)}
      >
        <DialogContent aria-describedby="commit-dirty-desc">
          <DialogHeader>
            <DialogTitle>Unsaved changes</DialogTitle>
            <DialogDescription id="commit-dirty-desc">
              {enable.saveRequired
                ? `The only changes are unsaved edits in ${dirtyPrompt?.length ?? 0} open file(s): save them to commit (tracked files only).`
                : enable.mode === "staged"
                ? `${dirtyPrompt?.length ?? 0} open file(s) have unsaved edits. Only staged changes are committed: saving writes the edits to disk but does not stage them.`
                : `${dirtyPrompt?.length ?? 0} open file(s) have unsaved edits that are not part of the commit unless saved first (tracked files only).`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDirtyPrompt(null)}>
              Cancel
            </Button>
            {!enable.saveRequired && (
              <Button
                variant="outline"
                onClick={() => {
                  setDirtyPrompt(null);
                  void doCommit([]);
                }}
              >
                Commit without saving
              </Button>
            )}
            <Button
              onClick={() => {
                const ids = dirtyPrompt ?? [];
                setDirtyPrompt(null);
                void doCommit(ids);
              }}
            >
              {enable.mode === "staged"
                ? "Save all and commit staged"
                : "Save all and commit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
