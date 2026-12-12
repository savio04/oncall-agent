import { lstatSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, relative, resolve, sep } from "node:path"

import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"
import { analyzeFiles } from "@/domain/proposal/application/services/sensitive-files"

const denied = (message: string) =>
  new AppError(message, agentErrorCodes.toolPathDenied)

export const isInside = (root: string, path: string) => {
  const relativePath = relative(root, path)

  return (
    relativePath === "" ||
    (!relativePath.startsWith(`..${sep}`) &&
      relativePath !== ".." &&
      !isAbsolute(relativePath))
  )
}

/** True when the file (relative to the root) is `.git/**` or classified as blocked. */
export const isBlockedPath = (relativePath: string) =>
  analyzeFiles([relativePath.split(sep).join("/")]).blocked.length > 0

/** Real path of the root; call once per run. */
export const realRoot = (root: string) => realpathSync(root)

/** Nearest existing ancestor (or the path itself) resolved through symlinks. */
function realpathOfExisting(path: string): string {
  let current = path

  for (;;) {
    try {
      return resolve(realpathSync(current), relative(current, path))
    } catch {
      const parent = dirname(current)

      if (parent === current) throw denied("Path is outside the allowed root")

      current = parent
    }
  }
}

export interface ConfinedPath {
  /** Absolute real path (symlinks resolved). */
  absolute: string
  /** Path relative to the root, posix separators. */
  relative: string
}

/**
 * Resolves a model-supplied path inside `root` (a real path). Refuses `..`
 * escapes, absolute paths outside, symlink escapes, `.git/**` and files the
 * proposal module classifies as blocked. The target may not exist yet
 * (writes): its nearest existing ancestor is what gets resolved.
 */
export function confine(root: string, input: string): ConfinedPath {
  if (input.includes("\0")) throw denied("Invalid path")

  const lexical = resolve(root, input)

  if (!isInside(root, lexical)) {
    throw denied("Path is outside the allowed root")
  }

  const real = realpathOfExisting(lexical)

  if (!isInside(root, real)) {
    throw denied("Path is outside the allowed root")
  }

  const lexicalRelative = relative(root, lexical)
  const realRelative = relative(root, real)

  for (const candidate of [lexicalRelative, realRelative]) {
    if (candidate !== "" && isBlockedPath(candidate)) {
      throw denied("Access to this file is not allowed")
    }
  }

  return {
    absolute: real,
    relative: realRelative.split(sep).join("/"),
  }
}

/** Refuses a symlink as the final component (writes never follow links). */
export function refuseSymlink(path: string) {
  try {
    if (lstatSync(path).isSymbolicLink()) {
      throw denied("Writing through a symbolic link is not allowed")
    }
  } catch (error) {
    if (error instanceof AppError) throw error
  }
}
