import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { z } from "zod"

import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"

import { confine, refuseSymlink } from "./confine"
import {
  defineTool,
  maxGlobPaths,
  maxGrepMatches,
  maxReadBytes,
  maxWriteBytes,
} from "./tool"
import { walkFiles } from "./walk"

const failed = (message: string) =>
  new AppError(message, agentErrorCodes.toolFailed)

const maxEditableBytes = 1024 * 1024
const maxScannedBytes = 1024 * 1024
const maxLineChars = 300

export const readFileTool = defineTool({
  name: "read_file",
  description: `Reads a text file inside the repository (up to ${maxReadBytes / 1024} KB; the rest is cut). Path relative to the repository root.`,
  parameters: {
    type: "object",
    properties: { path: { type: "string", description: "file path" } },
    required: ["path"],
    additionalProperties: false,
  },
  schema: z.object({ path: z.string().min(1) }),
  async run({ path }, { root }) {
    const target = confine(root, path)
    const stat = statSync(target.absolute)

    if (!stat.isFile()) throw failed("Not a regular file")

    const size = Math.min(stat.size, maxReadBytes)
    const buffer = Buffer.alloc(size)
    const descriptor = openSync(target.absolute, "r")

    try {
      readSync(descriptor, buffer, 0, size, 0)
    } finally {
      closeSync(descriptor)
    }

    const text = buffer.toString("utf8")

    return stat.size > maxReadBytes
      ? `${text}\n[truncated: file has ${stat.size} bytes]`
      : text
  },
})

function isBinary(buffer: Buffer) {
  return buffer.subarray(0, 8000).includes(0)
}

export const grepTool = defineTool({
  name: "grep",
  description: `Searches files for a regular expression (JavaScript syntax). Returns at most ${maxGrepMatches} matches as path:line:text. Skips .git, node_modules, binary and sensitive files.`,
  parameters: {
    type: "object",
    properties: {
      pattern: { type: "string", description: "regular expression" },
      path: {
        type: "string",
        description: "directory or file to search (default: root)",
      },
      ignore_case: { type: "boolean" },
    },
    required: ["pattern"],
    additionalProperties: false,
  },
  schema: z.object({
    pattern: z.string().min(1).max(300),
    path: z.string().optional(),
    ignore_case: z.boolean().optional(),
  }),
  async run({ pattern, path, ignore_case }, { root, signal }) {
    let regex: RegExp

    try {
      regex = new RegExp(pattern, ignore_case ? "i" : "")
    } catch {
      throw failed("Invalid regular expression")
    }

    const start = confine(root, path ?? ".")
    const stat = statSync(start.absolute)
    const files = stat.isFile()
      ? [start.relative]
      : walkFiles(root, start.absolute)
    const matches: string[] = []
    let more = false

    for (const file of files) {
      if (signal.aborted) break

      const full = join(root, file)
      let buffer: Buffer

      try {
        if (statSync(full).size > maxScannedBytes) continue

        buffer = readFileSync(full)
      } catch {
        continue
      }

      if (isBinary(buffer)) continue

      const lines = buffer.toString("utf8").split("\n")

      for (const [index, line] of lines.entries()) {
        if (!regex.test(line.slice(0, 2000))) continue

        if (matches.length >= maxGrepMatches) {
          more = true
          break
        }

        matches.push(`${file}:${index + 1}:${line.slice(0, maxLineChars)}`)
      }

      if (more) break
    }

    if (matches.length === 0) return "No matches."

    return more
      ? `${matches.join("\n")}\n[truncated at ${maxGrepMatches} matches]`
      : matches.join("\n")
  },
})

function globToRegex(pattern: string): RegExp {
  let source = ""

  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]!

    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index++

        if (pattern[index + 1] === "/") {
          index++
          source += "(?:.*/)?"
        } else {
          source += ".*"
        }
      } else {
        source += "[^/]*"
      }
    } else if (char === "?") {
      source += "[^/]"
    } else {
      source += char.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")
    }
  }

  return new RegExp(`^${source}$`)
}

export const globTool = defineTool({
  name: "glob",
  description: `Lists files matching a glob pattern (*, **, ?), relative to the repository root, e.g. "src/**/*.ts". At most ${maxGlobPaths} paths. Skips .git, node_modules and sensitive files.`,
  parameters: {
    type: "object",
    properties: { pattern: { type: "string" } },
    required: ["pattern"],
    additionalProperties: false,
  },
  schema: z.object({ pattern: z.string().min(1).max(300) }),
  async run({ pattern }, { root, signal }) {
    const normalized = pattern.replace(/^\.\//, "")

    if (normalized.startsWith("/") || normalized.split("/").includes("..")) {
      throw new AppError(
        "Pattern must stay inside the repository",
        agentErrorCodes.toolPathDenied,
      )
    }

    const regex = globToRegex(
      normalized.includes("/") ? normalized : `**/${normalized}`,
    )
    const found: string[] = []
    let more = false

    for (const file of walkFiles(root, root)) {
      if (signal.aborted) break

      if (!regex.test(file)) continue

      if (found.length >= maxGlobPaths) {
        more = true
        break
      }

      found.push(file)
    }

    if (found.length === 0) return "No files."

    return more
      ? `${found.join("\n")}\n[truncated at ${maxGlobPaths} paths]`
      : found.join("\n")
  },
})

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Replaces an exact string in an existing file. old_string must match exactly once (include surrounding lines to make it unique) unless replace_all is true.",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string" },
      old_string: { type: "string" },
      new_string: { type: "string" },
      replace_all: { type: "boolean" },
    },
    required: ["path", "old_string", "new_string"],
    additionalProperties: false,
  },
  schema: z.object({
    path: z.string().min(1),
    old_string: z.string().min(1),
    new_string: z.string().max(maxWriteBytes),
    replace_all: z.boolean().optional(),
  }),
  async run({ path, old_string, new_string, replace_all }, { root }) {
    const target = confine(root, path)
    refuseSymlink(resolve(root, path))
    const stat = statSync(target.absolute)

    if (!stat.isFile() || stat.size > maxEditableBytes) {
      throw failed("File is not editable")
    }

    const content = readFileSync(target.absolute, "utf8")
    const count = content.split(old_string).length - 1

    if (count === 0) throw failed("old_string not found")

    if (count > 1 && !replace_all) {
      throw failed(
        `old_string matches ${count} times; add context or set replace_all`,
      )
    }

    const updated = content.split(old_string).join(new_string)

    writeFileSync(target.absolute, updated)

    return `Edited ${target.relative} (${count} replacement${count > 1 ? "s" : ""}).`
  },
})

export const writeFileTool = defineTool({
  name: "write_file",
  description: `Creates or overwrites a file with the given content (up to ${maxWriteBytes / 1024} KB). Parent directories are created.`,
  parameters: {
    type: "object",
    properties: { path: { type: "string" }, content: { type: "string" } },
    required: ["path", "content"],
    additionalProperties: false,
  },
  schema: z.object({ path: z.string().min(1), content: z.string() }),
  async run({ path, content }, { root }) {
    if (Buffer.byteLength(content) > maxWriteBytes) {
      throw failed("Content is too large")
    }

    const target = confine(root, path)

    refuseSymlink(resolve(root, path))

    try {
      if (statSync(target.absolute).isDirectory()) {
        throw failed("Path is a directory")
      }
    } catch (error) {
      if (error instanceof AppError) throw error
    }

    mkdirSync(dirname(target.absolute), { recursive: true })
    writeFileSync(target.absolute, content)

    return `Wrote ${target.relative} (${Buffer.byteLength(content)} bytes).`
  },
})
