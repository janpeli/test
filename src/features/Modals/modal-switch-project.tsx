import {
  closeModals,
  discardAndSwitchProject,
  getLeaveReasons,
  saveAllAndSwitchProject,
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

function ModalSwitchProject() {
  const [saving, setSaving] = useState(false);
  // Fixed for this prompt (the modal is keyed per prompt).
  const [{ unsaved, busyTerminals }] = useState(getLeaveReasons);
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
            One or more open files have unsaved changes. Do you want to save
            them before closing the project?
          </DialogDescription>
        )}
        {busy && <DialogDescription>{terminalsText(busyTerminals, "project")}</DialogDescription>}
      </DialogHeader>

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary" disabled={saving} onClick={closeModals}>
            Cancel
          </Button>
        </DialogClose>

        <Button
          variant="destructive"
          disabled={saving}
          onClick={discardAndSwitchProject}
        >
          {unsaved ? "Don't save" : "Close anyway"}
        </Button>

        {unsaved && (
          <Button
            disabled={saving}
            onClick={() => {
              setSaving(true);
              void saveAllAndSwitchProject();
            }}
          >
            Save all
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export default ModalSwitchProject;
