// Store/IPC-bound persistence for the DBML diagram's sidecar layout file. The
// git-friendly parse/serialize logic itself is pure (dbml-layout-file.core.ts,
// unit-tested); this module is the thin wrapper that reads the project folder
// from Redux and does the actual file I/O over the existing generic
// getOptionalFileContent/saveFileContent IPC (no dedicated channel needed — the
// sidecar is just another file under the project folder).

import { store } from "@/app/store";
import {
  DbmlLayoutFile,
  parseDbmlLayoutFile,
  serializeDbmlLayoutFile,
  sidecarPathFor,
} from "./dbml-layout-file.core";

/**
 * Returns `null` when no sidecar exists yet (first time this file is opened)
 * so the caller can tell "nothing saved — free to auto-layout" apart from "a
 * saved layout exists and genuinely has no tables in it". A sidecar that
 * exists but fails to parse still resolves to `emptyDbmlLayoutFile()`, not
 * `null` — the file is there, it's just empty/corrupt.
 */
export async function readDbmlLayout(dbmlFileId: string): Promise<DbmlLayoutFile | null> {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) return null;
  try {
    const result = await window.project.getOptionalFileContent({
      filePath: sidecarPathFor(dbmlFileId),
      folderPath,
    });
    // No sidecar yet (first time this file is opened) — start empty.
    return result ? parseDbmlLayoutFile(result.content) : null;
  } catch {
    // Unreadable sidecar (permissions etc.) — treat as absent.
    return null;
  }
}

export async function writeDbmlLayout(
  dbmlFileId: string,
  layout: DbmlLayoutFile
): Promise<void> {
  const folderPath = store.getState().projectAPI.folderPath;
  if (!folderPath) return;
  await window.project.saveFileContent({
    filePath: sidecarPathFor(dbmlFileId),
    folderPath,
    content: serializeDbmlLayoutFile(layout),
  });
}
