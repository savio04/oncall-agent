import { describe, expect, it } from "vitest"

import { AppError } from "@/core/errors/app-error"
import { fixPolicy } from "@/domain/agent/application/services/fix-policy"
import { triagePolicy } from "@/domain/agent/application/services/triage-policy"

describe("fixPolicy", () => {
  it("without a test command: no Bash in any list", () => {
    const policy = fixPolicy()

    expect(policy.tools).toEqual(["Read", "Grep", "Glob", "Edit", "Write"])
    expect(policy.allowedTools.some((tool) => tool.startsWith("Bash"))).toBe(
      false,
    )
    expect(policy.allowedTools).toEqual(
      expect.arrayContaining([
        "Edit",
        "Write",
        "mcp__logs__search_logs",
        "mcp__logs__error_summary",
      ]),
    )
  })

  it("with a test command: Bash allowed only for the exact command, no wildcard", () => {
    const policy = fixPolicy("go test ./pkg")

    expect(policy.tools).toContain("Bash")
    expect(policy.allowedTools).toContain("Bash(go test ./pkg)")
    expect(policy.allowedTools).not.toContain("Bash")
    expect(
      policy.allowedTools.filter((tool) => tool.startsWith("Bash")),
    ).toHaveLength(1)
    expect(policy.allowedTools.join(" ")).not.toContain("*")
  })

  it("accepts simple commands", () => {
    for (const command of ["pnpm test", "npm test", "go test ./..."]) {
      expect(() => fixPolicy(command)).not.toThrow()
    }
  })

  it("rejects empty, chained or metacharacter commands", () => {
    const bad = [
      "",
      "  ",
      " pnpm test",
      "pnpm test; rm -rf /",
      "a && b",
      "a | b",
      "$(x)",
      "`x`",
      "a\nb",
      "a\rb",
      "a > f",
      "a < f",
      "(a)",
      "{a}",
      "a\\b",
      'a "b"',
      "a 'b'",
      "a *",
      "a ?",
      "a & b",
    ]

    for (const command of bad) {
      try {
        fixPolicy(command)
        expect.fail(`accepted ${JSON.stringify(command)}`)
      } catch (error) {
        expect(error, JSON.stringify(command)).toBeInstanceOf(AppError)
        expect((error as AppError).code).toBe("INVALID_TEST_COMMAND")
      }
    }
  })

  it("denies writes to .git and .gitattributes", () => {
    expect(fixPolicy().disallowedTools).toEqual([
      "Edit(.git/**)",
      "Write(.git/**)",
      "Edit(**/.git/**)",
      "Write(**/.git/**)",
      "Edit(.gitattributes)",
      "Write(.gitattributes)",
    ])
    expect(fixPolicy("pnpm test").disallowedTools).toContain("Edit(.git/**)")
  })
})

describe("triagePolicy", () => {
  it("is read-only with the logs MCP by exact name", () => {
    expect(triagePolicy.tools).toEqual(["Read", "Grep", "Glob"])
    expect(triagePolicy.allowedTools).toEqual([
      "Read",
      "Grep",
      "Glob",
      "mcp__logs__search_logs",
      "mcp__logs__error_summary",
    ])
    expect(triagePolicy.disallowedTools).toBeUndefined()
  })
})
