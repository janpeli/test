import {
  closeModals,
  closeWithoutSaving,
  getWindowCloseReasons,
} from "@/API/GUI-api/modal-api";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { terminalsText } from "./terminals-text";

// Window close / reload guard (see unsaved-changes-guard.tsx).
function ModalUnsavedChanges() {
  // Fixed for this prompt.
  const [{ unsaved, busyTerminals }] = useState(getWindowCloseReasons);
  const busy = busyTerminals.length > 0;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-destructive" />
          {unsaved ? "Unsaved changes" : "Running terminals"}
        </DialogTitle>
        {unsaved && (
          <DialogDescription>
            One or more open files have unsaved changes. Closing now will
            discard them.
          </DialogDescription>
        )}
        {busy && (
          <DialogDescription>{terminalsText(busyTerminals, "window")}</DialogDescription>
        )}
      </DialogHeader>

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary" onClick={closeModals}>
            Cancel
          </Button>
        </DialogClose>

        <Button variant="destructive" onClick={closeWithoutSaving}>
          {unsaved ? "Close without saving" : "Close anyway"}
        </Button>
      </DialogFooter>
    </>
  );
}

export default ModalUnsavedChanges;
