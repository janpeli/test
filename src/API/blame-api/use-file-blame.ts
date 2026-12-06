import { useEffect, useMemo } from "react";
import { useAppSelector } from "@/hooks/hooks";
import { selectGitInfo } from "@/API/git-api/git-api.selectors";
import type { GitBlameLine } from "electron/src/project";
import { blameMatchesContent, blameText } from "@/lib/blame/blame.core";
import { ensureBlameFresh } from "./blame-api";

export interface FileBlame {
  enabled: boolean;
  lines: GitBlameLine[] | null;
  loading: boolean;
  error: string | null;
  // The editor buffer differs from the blamed file on disk (unsaved edits, or
  // a save whose refetch has not landed yet): consumers dim the display.
  stale: boolean;
  // The exact text that was blamed (the file on disk), or null.
  text: string | null;
}

/**
 * Blame state for `fileId`, plus staleness against the buffer `content`.
 * Every consumer also (re)triggers a fetch when Blame is on and git state
 * changed (saves and `.git` changes replace `gitAPI.info`); `ensureBlameFresh`
 * de-duplicates, so several consumers of one file cost a single IPC call.
 */
export function useFileBlame(
  fileId: string | undefined,
  content: string | undefined
): FileBlame {
  const entry = useAppSelector((s) =>
    fileId ? s.blameAPI.files[fileId] : undefined
  );
  const gitInfo = useAppSelector(selectGitInfo);
  const enabled = entry?.enabled === true;

  useEffect(() => {
    if (fileId && enabled) ensureBlameFresh(fileId);
  }, [fileId, enabled, gitInfo]);

  const lines = entry?.lines ?? null;
  const text = useMemo(() => (lines ? blameText(lines) : null), [lines]);
  // A string compare, re-run only when the buffer or the blame changes.
  const stale = useMemo(
    () => text !== null && content !== undefined && !blameMatchesContent(text, content),
    [text, content]
  );

  return {
    enabled,
    lines,
    loading: entry?.loading === true,
    error: entry?.error ?? null,
    stale,
    text,
  };
}
