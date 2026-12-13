import {
  closeModals,
  discardAndSwitchProject,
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

function ModalSwitchProject() {
  const [saving, setSaving] = useState(false);

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-destructive" />
          Unsaved changes
        </DialogTitle>
        <DialogDescription>
          One or more open files have unsaved changes. Do you want to save them
          before closing the project?
        </DialogDescription>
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
          Don't save
        </Button>

        <Button
          disabled={saving}
          onClick={() => {
            setSaving(true);
            void saveAllAndSwitchProject();
          }}
        >
          Save all
        </Button>
      </DialogFooter>
    </>
  );
}

export default ModalSwitchProject;
