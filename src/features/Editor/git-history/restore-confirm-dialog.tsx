import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type RestoreConfirmDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Short hash of the commit being restored. */
  revision: string;
  onConfirm: () => void;
};

/**
 * Asked before "Restore this version" replaces an editor that has unsaved
 * changes. A local controlled Radix dialog (same pattern as the canvas export
 * modal), not a global modal-api type: it only lives while the HISTORY pane
 * does. Being `role="dialog"`, it is picked up by use-overlay-cover.ts, which
 * hides the drawio iframes underneath while it is open.
 */
export function RestoreConfirmDialog({
  open,
  onOpenChange,
  revision,
  onConfirm,
}: RestoreConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            Replace unsaved changes?
          </DialogTitle>
          <DialogDescription>
            The editor has unsaved changes. Restoring {revision} replaces the
            editor content with the file as of that commit. Nothing is written
            to disk or to the repository — you can still undo the restore or
            close the file without saving.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            Restore
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
