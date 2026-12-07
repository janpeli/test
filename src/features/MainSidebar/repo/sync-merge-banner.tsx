import { useState } from "react";
import { GitMerge } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Banner shown while a merge is in progress (MERGE_HEAD exists): conflicted
 * file count and an "Abort merge" action behind a confirmation. Committing
 * (Changes section) concludes the merge instead.
 */
export function SyncMergeBanner({
  conflictedCount,
  conflictedOutside,
  disabled,
  onAbort,
}: {
  conflictedCount: number;
  // Repo-root paths of conflicts outside the project (subfolder projects):
  // they block the commit but can't be resolved from the Repo panel.
  conflictedOutside: string[];
  disabled: boolean;
  // Runs the (dirty-guarded) abort after the user confirmed.
  onAbort: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <div
      role="status"
      aria-label="Merge in progress"
      className="mx-2 mb-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-1.5 text-sm"
    >
      <div className="flex items-center gap-1.5 font-medium">
        <GitMerge className="h-3.5 w-3.5 shrink-0" />
        Merge in progress
      </div>
      <div className="text-xs text-muted-foreground mt-0.5">
        {conflictedCount > 0
          ? `${conflictedCount} conflicted file${conflictedCount === 1 ? "" : "s"} — resolve the conflicts in SOURCE, mark them resolved, then commit.`
          : conflictedOutside.length === 0
            ? "All conflicts resolved — commit to conclude the merge."
            : null}
        {conflictedOutside.length > 0 && (
          <div>
            {`${conflictedOutside.length} conflicted file${conflictedOutside.length === 1 ? "" : "s"} outside the project (${conflictedOutside.slice(0, 3).join(", ")}${conflictedOutside.length > 3 ? ", …" : ""}) — resolve with git before committing.`}
          </div>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 mt-1.5 text-xs"
        disabled={disabled}
        onClick={() => setConfirmOpen(true)}
      >
        Abort merge
      </Button>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent aria-describedby="abort-merge-desc">
          <DialogHeader>
            <DialogTitle>Abort merge?</DialogTitle>
            <DialogDescription id="abort-merge-desc">
              This runs <span className="font-mono">git merge --abort</span>: the
              merge is cancelled and the files are restored to their state
              before the merge. Conflict resolutions made so far are lost.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false);
                onAbort();
              }}
            >
              Abort merge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
