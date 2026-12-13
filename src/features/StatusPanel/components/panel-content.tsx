// src\features\StatusPanel\components\panel-content.tsx
import { OutputPanel } from "./output-panel";
import { ErrorPanel } from "./error-panel";
import { TerminalPanel } from "./terminal-panel";
import { useAppSelector } from "@/hooks/hooks";
import { selectActiveList } from "@/API/GUI-api/status-panel.slice";
import { cn } from "@/lib/utils";

export const PanelContent = () => {
  const activeList = useAppSelector(selectActiveList);
  return (
    <div className="flex-1 min-h-0 relative">
      {activeList !== "Terminal" && (
        <div className="absolute inset-0 overflow-auto p-4">
          {activeList === "Output" && <OutputPanel />}
          {activeList === "Error" && <ErrorPanel />}
        </div>
      )}
      {/* Always mounted: terminals keep running while another tab is shown. */}
      <div className={cn("absolute inset-0", activeList !== "Terminal" && "hidden")}>
        <TerminalPanel />
      </div>
    </div>
  );
};
