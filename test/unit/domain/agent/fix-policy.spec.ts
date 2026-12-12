import { describe, expect, it } from "vitest"

import { AppError } from "@/core/errors/app-error"
import {
  fixPolicy,
  parseTestCommand,
} from "@/domain/agent/application/services/fix-policy"
import { triagePolicy } from "@/domain/agent/application/services/triage-policy"

describe("fixPolicy", () => {
  it("without a test command: edit tools but no run_tests", () => {
    const policy = fixPolicy()

    expect(policy.tools).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
      "edit_file",
      "write_file",
    ])
    expect(policy.testCommand).toBeUndefined()
  })

  it("with a test command: run_tests runs exactly that command (program + args, no shell)", () => {
    const policy = fixPolicy("go test ./pkg")

    expect(policy.tools).toContain("run_tests")
    expect(policy.testCommand).toEqual(["go", "test", "./pkg"])
  })

  it("accepts simple commands", () => {
    for (const command of ["pnpm test", "npm test", "go test ./..."]) {
      expect(() => fixPolicy(command)).not.toThrow()
    }

    expect(parseTestCommand("pnpm  test")).toEqual(["pnpm", "test"])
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
})

describe("triagePolicy", () => {
  it("is read-only: reading and logs tools only", () => {
    expect(triagePolicy.tools).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
    ])
    expect(triagePolicy.testCommand).toBeUndefined()
  })
})
