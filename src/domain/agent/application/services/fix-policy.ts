import { AppError } from "@/core/errors/app-error"

import { agentErrorCodes } from "../agent-error-codes"
import { Policy } from "./tool-policy"

/**
 * Rule for the test command (it comes from operator configuration, never from
 * the caller): plain text only, such as `pnpm test`, `npm test` or
 * `go test ./...`. Rejects empty, surrounding spaces, line breaks and shell
 * metacharacters ; | & $ ` < > ( ) { } \ " ' * ? so the command is executed
 * exactly as written, with no shell and nothing chained.
 */
const forbidden = /[\n\r;|&$`<>(){}\\"'*?]/

/** Validates the command and splits it into program + arguments. */
export function parseTestCommand(command: string): string[] {
  if (
    command.trim() === "" ||
    command !== command.trim() ||
    forbidden.test(command)
  ) {
    throw new AppError(
      "Invalid test command: use plain text only, with no line breaks or shell metacharacters",
      agentErrorCodes.invalidTestCommand,
    )
  }

  return command.split(/\s+/)
}

/**
 * Fix policy: edits files; `run_tests` exists only with a test command.
 * Writes to `.git` and `.gitattributes` are refused by the tools themselves
 * (path guard); the bot also checks the clone's integrity after the run.
 */
export function fixPolicy(testCommand?: string): Policy {
  const base = [
    "read_file",
    "grep",
    "glob",
    "list_log_sources",
    "search_logs",
    "error_summary",
    "edit_file",
    "write_file",
  ] as const

  if (testCommand === undefined) {
    return { tools: base }
  }

  return {
    tools: [...base, "run_tests"],
    testCommand: parseTestCommand(testCommand),
  }
}
