import { closeModals, overwriteFromConflictModal } from "@/API/GUI-api/modal-api";
import { Button } from "@/components/ui/button";
import {
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle } from "lucide-react";
import { useAppSelector } from "@/hooks/hooks";

function ModalFileConflict() {
  // The modal id is the file id. A never-saved file conflicts when something
  // already exists at its path (e.g. a pull added it), not because it changed.
  const isNew = useAppSelector((state) => {
    const id = state.modalAPI.id;
    for (const ed of state.editorAPI.editors) {
      const f = ed.editedFiles.find((x) => x.id === id);
      if (f) return !!f.isNew;
    }
    return false;
  });
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-destructive" />
          {isNew ? "File already exists" : "File changed on disk"}
        </DialogTitle>
        <DialogDescription>
          {isNew
            ? "A file already exists at this path on disk. Saving now will replace it with this new file."
            : "This file has changed on disk since it was opened. Saving now will overwrite those external changes."}
        </DialogDescription>
      </DialogHeader>

      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary" onClick={closeModals}>
            Cancel
          </Button>
        </DialogClose>

        <Button variant="destructive" onClick={overwriteFromConflictModal}>
          Overwrite
        </Button>
      </DialogFooter>
    </>
  );
}

export default ModalFileConflict;
