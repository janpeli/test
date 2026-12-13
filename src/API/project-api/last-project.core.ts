// Remembers the open project's folder across app restarts. Storage is injected
// so this stays testable without a DOM; storage failures are never fatal.

type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const LAST_PROJECT_KEY = "last-project-folder";

export function getLastProject(storage: KeyValueStorage): string | null {
  try {
    return storage.getItem(LAST_PROJECT_KEY) || null;
  } catch {
    return null;
  }
}

export function rememberLastProject(storage: KeyValueStorage, folder: string) {
  try {
    storage.setItem(LAST_PROJECT_KEY, folder);
  } catch {
    // Not remembered; the project still opens.
  }
}

export function forgetLastProject(storage: KeyValueStorage) {
  try {
    storage.removeItem(LAST_PROJECT_KEY);
  } catch {
    // Nothing useful to do.
  }
}

/**
 * Whether a failed open of the remembered project means it is gone (folder or
 * project.yaml deleted/moved) rather than temporarily unreadable.
 */
export function isProjectGone(errorMessage: string): boolean {
  return /\bENOENT\b|\bENOTDIR\b|no such file or directory/i.test(errorMessage);
}
