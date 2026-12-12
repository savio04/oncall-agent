import { Dirent, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"

import { isBlockedPath } from "./confine"

const skipped = new Set([".git", "node_modules"])
const maxFiles = 50_000

/**
 * Files under `start` (absolute, inside the root), depth-first.
 * Skips `.git`, `node_modules`, symlinks and blocked (sensitive) files.
 * Yields paths relative to `root` with `/` separators.
 */
export function* walkFiles(root: string, start: string): Generator<string> {
  let seen = 0
  const stack = [start]

  while (stack.length > 0) {
    const directory = stack.pop()!
    let entries: Dirent[]

    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      continue
    }

    entries.sort((a, b) => b.name.localeCompare(a.name))

    for (const entry of entries) {
      if (skipped.has(entry.name) || entry.isSymbolicLink()) continue

      const full = join(directory, entry.name)

      if (entry.isDirectory()) {
        stack.push(full)
        continue
      }

      if (!entry.isFile()) continue

      const relativePath = relative(root, full)

      if (isBlockedPath(relativePath)) continue

      if (++seen > maxFiles) return

      yield relativePath.split(sep).join("/")
    }
  }
}
