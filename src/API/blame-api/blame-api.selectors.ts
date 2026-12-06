import type { RootState } from "../../app/store";
import type { BlameFileState } from "./blame-api.slice";

/** Blame state for a file, or undefined when Blame is off for it. */
export const selectFileBlame = (
  state: RootState,
  params: { fileId: string }
): BlameFileState | undefined => state.blameAPI.files[params.fileId];

export const selectBlameEnabled = (
  state: RootState,
  params: { fileId: string }
): boolean => state.blameAPI.files[params.fileId]?.enabled === true;
