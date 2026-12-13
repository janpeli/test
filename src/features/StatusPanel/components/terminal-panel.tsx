import { useEffect, useRef } from "react";
import { TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppSelector } from "@/hooks/hooks";
import {
  selectActiveTerminalKey,
  selectTerminalTabs,
} from "@/API/terminal-api/terminal.slice";
import { attachTerminal, newTerminal } from "@/API/terminal-api/terminal-api";
import { selectProjectPath } from "@/API/project-api/project-api.selectors";

/** All terminal tabs stay mounted; only the active one is visible. */
export const TerminalPanel = () => {
  const tabs = useAppSelector(selectTerminalTabs);
  const activeKey = useAppSelector(selectActiveTerminalKey);
  const projectPath = useAppSelector(selectProjectPath);

  if (tabs.length === 0) {
    return (
      <div className="h-full flex items-center justify-center">
        <button
          onClick={() => void newTerminal()}
          disabled={!projectPath}
          className="flex items-center gap-2 px-3 py-1.5 rounded text-sm text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10 disabled:opacity-50 disabled:pointer-events-none"
        >
          <TerminalSquare size={16} />
          {projectPath ? "New Terminal" : "Open a project to start a terminal"}
        </button>
      </div>
    );
  }

  return (
    <div className="h-full relative">
      {tabs.map((t) => (
        <TerminalView key={t.key} termKey={t.key} visible={t.key === activeKey} />
      ))}
    </div>
  );
};

const TerminalView = ({ termKey, visible }: { termKey: number; visible: boolean }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    return attachTerminal(termKey, ref.current);
  }, [termKey]);
  return (
    <div
      ref={ref}
      className={cn("absolute inset-0 pl-2 pt-1", !visible && "hidden")}
      role="tabpanel"
      id={`terminal-panel-${termKey}`}
    />
  );
};
