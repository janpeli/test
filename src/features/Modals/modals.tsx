import { useAppSelector } from "@/hooks/hooks";
import { selectModalState } from "@/API/GUI-api/modal.slice";
import { Dialog, DialogSimpleContent } from "@/components/ui/dialog";
import ModalCreateNewObject from "./modal-create-new-object";
import ModalCreateNewProject from "./modal-create-new-project";
import ModalCreateNewFolder from "./modal-create-new-folder";
import ModalAddNewPlugin from "./modal-add-new-plugin";
import ModalCreateNewModel from "./modal-create-new-model";
import ModalCreateNewMarkdown from "./modal-create-new-markdown";
import ModalCreateNewSql from "./modal-create-new-sql";
import ModalCreateNewCanvas from "./modal-create-new-canvas";
import ModalCreateNewDrawio from "./modal-create-new-drawio";
import ModalCreateNewDbml from "./modal-create-new-dbml";
import ModalRename from "./modal-rename";
import ModalDeleteConfirm from "./modal-delete-confirm";
import ModalUnsavedChanges from "./modal-unsaved-changes";
import ModalCloseUnsaved from "./modal-close-unsaved";
import ModalSwitchProject from "./modal-switch-project";
import ModalFileConflict from "./modal-file-conflict";
import ModalSearchHelp from "./modal-search-help";

const Modals = () => {
  const { isOpen, type, id } = useAppSelector(selectModalState);

  return (
    <Dialog
      open={isOpen}
      modal={false} // This is crucial - allows focus to reach portaled content
    >
      {/* Render a manual backdrop when open, the default radix behaviour has problems with nested modals and will cause comboboxes to stop working  */}
      {isOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
      )}
      <DialogSimpleContent
        // className="sm:max-w-[425px] md:max-w-3xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // bug in radix
          document.body.style.pointerEvents = "";
        }}
      >
        {type === "create-object" && <ModalCreateNewObject />}
        {type === "create-project" && <ModalCreateNewProject />}
        {type === "create-folder" && <ModalCreateNewFolder />}
        {type === "add-plugin" && <ModalAddNewPlugin />}
        {type === "create-model" && <ModalCreateNewModel />}
        {type === "create-markdown" && <ModalCreateNewMarkdown />}
        {type === "create-sql" && <ModalCreateNewSql />}
        {type === "create-canvas" && <ModalCreateNewCanvas />}
        {type === "create-drawio" && <ModalCreateNewDrawio />}
        {type === "create-dbml" && <ModalCreateNewDbml />}
        {type === "rename" && <ModalRename />}
        {type === "delete-confirm" && <ModalDeleteConfirm />}
        {type === "unsaved-changes" && <ModalUnsavedChanges />}
        {type === "close-unsaved" && <ModalCloseUnsaved />}
        {type === "switch-project" && <ModalSwitchProject key={id} />}
        {type === "file-conflict" && <ModalFileConflict />}
        {type === "search-help" && <ModalSearchHelp />}
      </DialogSimpleContent>
    </Dialog>
  );
};

export default Modals;
