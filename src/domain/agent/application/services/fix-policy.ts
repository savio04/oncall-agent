import { AppError } from "@/core/errors/app-error"

import { agentErrorCodes } from "../agent-error-codes"
import { Policy } from "./tool-policy"

/**
 * Rule for the test command (it comes from operator configuration, never from
 * the caller): plain text only, such as `pnpm test`, `npm test` or
 * `go test ./...`. Rejects empty, surrounding spaces, line breaks and shell
 * metacharacters ; | & $ ` < > ( ) { } \ " ' * ? so the rule Bash(<command>)
 * allows exactly that command and nothing chained.
 */
const forbidden = /[\n\r;|&$`<>(){}\\"'*?]/

function validateCommand(command: string) {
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
}

/**
 * Defense in depth: the agent does not write to .git (hooks, config) nor to
 * .gitattributes. The bot also checks the clone's integrity after the run.
 * NOTE: the pattern syntax (Edit(...), Write(...), Bash(...)) comes from the
 * Claude Code documentation and has not yet been validated with the real claude.
 */
const denied = [
  "Edit(.git/**)",
  "Write(.git/**)",
  "Edit(**/.git/**)",
  "Write(**/.git/**)",
  "Edit(.gitattributes)",
  "Write(.gitattributes)",
]

/** Fix policy: edits files; Bash exists only with a test command, by exact match. */
export function fixPolicy(testCommand?: string): Policy {
  const base = ["Read", "Grep", "Glob", "Edit", "Write"]
  const bash: string[] = []

  if (testCommand !== undefined) {
    validateCommand(testCommand)
    bash.push(`Bash(${testCommand})`)
  }

  return {
    tools: [...base, ...(bash.length > 0 ? ["Bash"] : [])],
    allowedTools: [
      ...base,
      ...bash,
      "mcp__logs__search_logs",
      "mcp__logs__error_summary",
    ],
    disallowedTools: denied,
  }
}
