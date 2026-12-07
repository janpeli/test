import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { discardSummary } from "./changes-actions.core";

export interface DiscardRequest {
  paths: string[];
  untracked: ReadonlySet<string>;
}

const MAX_LISTED = 8;

function FileList({ paths }: { paths: string[] }) {
  return (
    <ul className="text-sm font-mono break-all list-disc pl-5">
      {paths.slice(0, MAX_LISTED).map((p) => (
        <li key={p}>{p}</li>
      ))}
      {paths.length > MAX_LISTED && (
        <li>and {paths.length - MAX_LISTED} more</li>
      )}
    </ul>
  );
}

/** Confirmation for the destructive Discard action (always shown). */
export function DiscardDialog({
  request,
  busy,
  onCancel,
  onConfirm,
}: {
  request: DiscardRequest | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (paths: string[]) => void;
}) {
  const summary = request
    ? discardSummary(request.paths, request.untracked)
    : { deleted: [], restored: [] };
  return (
    <Dialog open={request !== null} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent aria-describedby="discard-desc">
        <DialogHeader>
          <DialogTitle>Discard changes?</DialogTitle>
          <DialogDescription id="discard-desc">
            This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {summary.restored.length > 0 && (
          <div>
            <p className="text-sm mb-1">
              Unstaged changes will be reverted in:
            </p>
            <FileList paths={summary.restored} />
          </div>
        )}
        {summary.deleted.length > 0 && (
          <div>
            <p className="text-sm mb-1 text-destructive">
              Untracked files will be deleted:
            </p>
            <FileList paths={summary.deleted} />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => request && onConfirm(request.paths)}
          >
            Discard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
