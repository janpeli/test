import { useEffect, useState } from "react";
import { gitCreateNewBranch } from "@/API/git-api/git-sync-api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { validateBranchName } from "./branch-name.core";

/**
 * "Create branch…" dialog: a validated name (instant client-side check; git
 * re-validates in main) and a "Switch to it" checkbox (default on). The new
 * branch starts at the current commit, so switching to it never changes files.
 */
export function BranchCreateDialog({
  open,
  onOpenChange,
  existing,
  currentBranch,
  unborn = false,
  merging = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existing: readonly string[];
  currentBranch: string | null;
  /** No commits yet: main can only create-and-switch, so switching is forced. */
  unborn?: boolean;
  /** Merge in progress: git refuses to switch, so the branch is only created. */
  merging?: boolean;
}) {
  const [name, setName] = useState("");
  const [switchTo, setSwitchTo] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fresh form each time the dialog opens.
  useEffect(() => {
    if (open) {
      setName("");
      setSwitchTo(true);
      setTouched(false);
      setError(null);
    }
  }, [open]);

  const validation = validateBranchName(name, existing);

  const submit = async () => {
    setTouched(true);
    if (validation || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await gitCreateNewBranch(name, !merging && (switchTo || unborn));
      if (result.ok) onOpenChange(false);
      else setError(result.message);
    } finally {
      setBusy(false);
    }
  };

  const shownError = error ?? (touched && name.length > 0 ? validation : null);

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent aria-describedby="branch-create-desc">
        <DialogHeader>
          <DialogTitle>Create branch</DialogTitle>
          <DialogDescription id="branch-create-desc">
            {unborn
              ? "There are no commits yet: the new branch replaces the current one and gets the first commit."
              : `The new branch starts at the current commit${currentBranch ? ` of ${currentBranch}` : ""}.`}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="branch-create-name">Branch name</Label>
            <Input
              id="branch-create-name"
              aria-label="Branch name"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              placeholder="feature/my-change"
              value={name}
              disabled={busy}
              aria-invalid={shownError ? true : undefined}
              onChange={(e) => {
                setName(e.target.value);
                setTouched(true);
                setError(null);
              }}
            />
            {shownError && (
              <div role="alert" className="text-sm text-destructive whitespace-pre-line">
                {shownError}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="branch-create-switch"
              checked={!merging && (switchTo || unborn)}
              disabled={busy || unborn || merging}
              onCheckedChange={(c) => setSwitchTo(c === true)}
            />
            <Label htmlFor="branch-create-switch" className="font-normal">
              Switch to it{merging ? " (not possible during a merge)" : ""}
            </Label>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy || validation !== null}>
              {busy ? "Creating…" : "Create branch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
