import type { DatabaseSync } from "node:sqlite"

/**
 * Loads node:sqlite at runtime through getBuiltinModule: Vite 5 (vitest) strips
 * the `node:` prefix of this newer builtin and fails to resolve a static import.
 * Type imports (`import type`) elsewhere are erased and unaffected.
 */
export function createDatabaseSync(path: string): DatabaseSync {
  const sqlite = process.getBuiltinModule("node:sqlite")

  return new sqlite.DatabaseSync(path)
}
