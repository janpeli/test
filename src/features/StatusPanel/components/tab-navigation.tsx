// src\features\StatusPanel\components\tab-navigation.tsx
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Plus, X } from "lucide-react";
import {
  setActivePanel,
  toggleStatusPanel,
} from "@/API/GUI-api/status-panel-api";
import {
  selectActiveList,
  selectErrorList,
  type StatusPanelTab,
} from "@/API/GUI-api/status-panel.slice";
import {
  selectActiveTerminalKey,
  selectTerminalTabs,
} from "@/API/terminal-api/terminal.slice";
import {
  closeTerminal,
  newTerminal,
  selectTerminal,
  showTerminal,
} from "@/API/terminal-api/terminal-api";
import { selectProjectPath } from "@/API/project-api/project-api.selectors";
import { useAppSelector } from "@/hooks/hooks";

const PanelTab = ({
  tab,
  active,
  onSelect,
  children,
}: {
  tab: StatusPanelTab;
  active: boolean;
  onSelect: (tab: StatusPanelTab) => void;
  children: ReactNode;
}) => (
  <button
    onClick={() => onSelect(tab)}
    className={cn(
      "px-4 py-2 text-sm font-medium border-b-2 transition-colors flex items-center gap-2",
      active
        ? "border-foreground text-foreground bg-background"
        : "border-transparent text-muted-foreground hover:text-foreground"
    )}
    role="tab"
    aria-selected={active}
    aria-controls={`${tab.toLowerCase()}-panel`}
    id={`${tab.toLowerCase()}-tab`}
  >
    {children}
  </button>
);

export const TabNavigation = () => {
  const activeList = useAppSelector(selectActiveList);

  const onTabClick = (tab: StatusPanelTab) => {
    setActivePanel(tab);
    // Selecting the Terminal tab with none open starts one.
    if (tab === "Terminal") showTerminal();
  };

  return (
    <div className="flex border-b border-border bg-muted/30 justify-between items-center">
      <div className="flex" role="tablist" aria-label="Status panel tabs">
        <PanelTab tab="Output" active={activeList === "Output"} onSelect={onTabClick}>
          Output
        </PanelTab>
        <PanelTab tab="Error" active={activeList === "Error"} onSelect={onTabClick}>
          Error
          <ErrorCountPill />
        </PanelTab>
        <PanelTab tab="Terminal" active={activeList === "Terminal"} onSelect={onTabClick}>
          Terminal
        </PanelTab>
      </div>

      <div className="flex items-center min-w-0">
        {activeList === "Terminal" && <TerminalTabs />}
        {/* Close Button */}
        <button
          onClick={toggleStatusPanel}
          className="p-1 mr-2 rounded hover:bg-muted-foreground/10 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Close status panel"
        >
          <X size={16} />
        </button>
      </div>
    </div>
  );
};

/** Terminal session switcher: one chip per shell, plus "new terminal". */
const TerminalTabs = () => {
  const tabs = useAppSelector(selectTerminalTabs);
  const activeKey = useAppSelector(selectActiveTerminalKey);
  const projectPath = useAppSelector(selectProjectPath);

  return (
    <div
      className="flex items-center gap-1 mr-2 min-w-0 overflow-x-auto"
      role="tablist"
      aria-label="Terminals"
    >
      {tabs.map((t) => (
        <div
          key={t.key}
          className={cn(
            "group flex items-center rounded text-xs shrink-0",
            t.key === activeKey
              ? "bg-background text-foreground border border-border"
              : "text-muted-foreground hover:text-foreground border border-transparent"
          )}
        >
          <button
            onClick={() => selectTerminal(t.key)}
            className="pl-2 pr-1 py-0.5"
            role="tab"
            aria-selected={t.key === activeKey}
            aria-controls={`terminal-panel-${t.key}`}
          >
            {t.title}
          </button>
          <button
            onClick={() => closeTerminal(t.key)}
            className="p-0.5 mr-0.5 rounded opacity-60 hover:opacity-100 hover:bg-muted-foreground/10"
            aria-label={`Kill ${t.title}`}
            title="Kill terminal"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      <button
        onClick={() => void newTerminal()}
        disabled={!projectPath}
        className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted-foreground/10 disabled:opacity-50 disabled:pointer-events-none shrink-0"
        aria-label="New terminal"
        title="New terminal"
      >
        <Plus size={14} />
      </button>
    </div>
  );
};

const ErrorCountPill = () => {
  const errorList = useAppSelector(selectErrorList);
  const errorCount = errorList.length;
  return (
    <span
      className={cn(
        "text-xs px-2 py-0.5 rounded-full font-semibold min-w-[20px] text-center",
        errorCount === 0 ? "bg-gray-500 text-white" : "bg-red-500 text-white"
      )}
      aria-label={`${errorCount} error${errorCount === 1 ? "" : "s"}`}
    >
      {errorCount}
    </span>
  );
};
