import type { ReactNode } from "react";
import type { HistoryViewMode } from "./git-history.core";

/** One entry of the view switch. */
export interface HistoryViewOption {
  mode: HistoryViewMode;
  label: string;
  /** Rendered disabled (with `title` as the reason) when the file type lacks the mode. */
  disabled?: boolean;
  title?: string;
}

type HistoryViewSwitchProps = {
  options: readonly HistoryViewOption[];
  /** The *preferred* mode (highlighted even while a fallback is shown). */
  value: HistoryViewMode;
  onChange: (mode: HistoryViewMode) => void;
};

/**
 * Segmented Text / Fields (/ Preview, Task H) switch of the HISTORY pane.
 * Purely presentational and driven by `options`, so adding a mode means
 * adding an entry — see HISTORY_VIEW_MODES in git-history.core.ts.
 */
export function HistoryViewSwitch({ options, value, onChange }: HistoryViewSwitchProps) {
  return (
    <div
      role="radiogroup"
      aria-label="History view"
      className="inline-flex shrink-0 items-stretch h-[20px] rounded-[5px] border border-border overflow-hidden"
    >
      {options.map((opt) => {
        const selected = opt.mode === value && !opt.disabled;
        return (
          <button
            key={opt.mode}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={opt.disabled}
            title={opt.title}
            onClick={() => onChange(opt.mode)}
            className={`border-l border-border first:border-l-0 px-2 text-[10.5px] font-medium tracking-wide disabled:opacity-40 disabled:cursor-default ${
              selected
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground enabled:hover:bg-accent enabled:hover:text-accent-foreground"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

type HistoryToolbarProps = {
  /** Left: the view switch. */
  viewSwitch?: ReactNode;
  /** Middle: what is being compared (or a load error / fallback note). */
  label: ReactNode;
  /** Full text for the label's tooltip. */
  labelTitle?: string;
  /** Mode-specific controls (e.g. the Text mode's side-by-side toggle). */
  controls?: ReactNode;
  /**
   * Right: actions on the selected revision (Task H's "Restore this version").
   * Rendered after the controls, separated by a divider.
   */
  actions?: ReactNode;
};

/** The bar between the HISTORY pane's commit list and its content view. */
export function HistoryToolbar({
  viewSwitch,
  label,
  labelTitle,
  controls,
  actions,
}: HistoryToolbarProps) {
  return (
    <div className="flex items-center gap-2 px-3 h-[26px] border-b shrink-0 text-[11px] text-muted-foreground">
      {viewSwitch}
      <span className="truncate flex-1 min-w-0" title={labelTitle}>
        {label}
      </span>
      {controls}
      {actions && (
        <div className="flex items-center gap-1 border-l border-border pl-2 shrink-0">
          {actions}
        </div>
      )}
    </div>
  );
}
