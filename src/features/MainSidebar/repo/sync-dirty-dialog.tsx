import { useState } from "react";
import { saveEditedFile } from "@/API/editor-api/editor-api";
import { dirtyEditorFiles } from "@/API/git-api/git-sync-api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const MAX_LISTED = 8;

export interface DirtyPrompt {
  // What the user tried to do, e.g. "Pull" or "Switch to feature/x".
  action: string;
  files: { id: string; name: string }[];
  proceed: () => void;
}

/**
 * Shown when a pull / branch switch / merge abort is requested while open
 * editors have unsaved changes: those ops rewrite files on disk, so the app
 * refuses to run them over unsaved edits. "Save all and continue" saves every
 * dirty file (stopping on the first failure, e.g. a save conflict) and then
 * runs the op.
 */
export function SyncDirtyDialog({
  prompt,
  onClose,
}: {
  prompt: DirtyPrompt | null;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveAndContinue = async () => {
    if (!prompt) return;
    setSaving(true);
    setError(null);
    try {
      for (const file of dirtyEditorFiles()) {
        if (!(await saveEditedFile(file.id))) {
          setError(`Could not save "${file.name}". Resolve it, then try again.`);
          return;
        }
      }
      onClose();
      prompt.proceed();
    } finally {
      setSaving(false);
    }
  };

  const files = prompt?.files ?? [];
  return (
    <Dialog
      open={prompt !== null}
      onOpenChange={(open) => {
        if (!open && !saving) {
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent aria-describedby="sync-dirty-desc">
        <DialogHeader>
          <DialogTitle>Save changes first?</DialogTitle>
          <DialogDescription id="sync-dirty-desc">
            {prompt?.action ?? "This operation"} rewrites files on disk. These
            open files have unsaved changes — save them first:
          </DialogDescription>
        </DialogHeader>
        <ul className="text-sm font-mono break-all list-disc pl-5">
          {files.slice(0, MAX_LISTED).map((f) => (
            <li key={f.id} title={f.id}>
              {f.name}
            </li>
          ))}
          {files.length > MAX_LISTED && <li>and {files.length - MAX_LISTED} more</li>}
        </ul>
        {error && (
          <div role="alert" className="text-sm text-destructive whitespace-pre-line">
            {error}
          </div>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => {
              setError(null);
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void saveAndContinue()}>
            {saving ? "Saving…" : "Save all and continue"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
