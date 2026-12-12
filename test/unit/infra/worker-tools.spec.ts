import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { ToolRegistry } from "@/domain/agent/application/gateways/tool-registry"
import { fixPolicy } from "@/domain/agent/application/services/fix-policy"
import { triagePolicy } from "@/domain/agent/application/services/triage-policy"
import { createToolRegistry } from "@/infra/worker/tools/create-tool-registry"

let base: string
let root: string
let outside: string
let calls: { name: string; args: unknown }[]
const signal = new AbortController().signal

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "oncall-tools-"))
  root = join(base, "clone")
  outside = join(base, "outside")
  mkdirSync(join(root, "src"), { recursive: true })
  mkdirSync(join(root, ".git"))
  mkdirSync(join(root, "node_modules/pkg"), { recursive: true })
  mkdirSync(outside)
  writeFileSync(
    join(root, "src/a.ts"),
    "export const a = 1\nconst needle = 2\n",
  )
  writeFileSync(join(root, "src/b.ts"), "const needle = 3\n")
  writeFileSync(join(root, "README.md"), "hello\n")
  writeFileSync(join(root, ".env"), "NEEDLE_SECRET=1\n")
  writeFileSync(join(root, ".git/config"), "needle\n")
  writeFileSync(join(root, "node_modules/pkg/i.js"), "needle\n")
  writeFileSync(join(outside, "secret.txt"), "needle outside\n")
  calls = []
})
afterEach(() => rmSync(base, { recursive: true, force: true }))

const fixRegistry = (testCommand?: string, extra = {}): ToolRegistry =>
  createToolRegistry({
    policy: fixPolicy(testCommand),
    root,
    callLogsTool: async (name, args) => {
      calls.push({ name, args })

      return `masked ${name}`
    },
    ...extra,
  })
const triageRegistry = () =>
  createToolRegistry({
    policy: triagePolicy,
    root,
    callLogsTool: async () => "logs",
  })
const run = (registry: ToolRegistry, name: string, args: unknown) =>
  registry.execute(name, args, signal)

describe("registry and policy", () => {
  it("triage exposes only the read tools; fix adds edit/write (+ run_tests only with a command)", () => {
    const names = (registry: ToolRegistry) =>
      registry.definitions().map((tool) => tool.name)

    expect(names(triageRegistry())).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
    ])
    expect(names(fixRegistry())).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
      "edit_file",
      "write_file",
    ])
    expect(names(fixRegistry("pnpm test"))).toContain("run_tests")
  })

  it("a tool outside the policy cannot be executed even when called directly", async () => {
    const output = await run(triageRegistry(), "write_file", {
      path: "x.txt",
      content: "x",
    })

    expect(output).toEqual({ content: "tool not available", isError: true })
    expect(existsSync(join(root, "x.txt"))).toBe(false)
  })

  it("invalid arguments come back as an error for the model", async () => {
    const output = await run(fixRegistry(), "read_file", { path: 5 })

    expect(output.isError).toBe(true)
    expect(output.content).toMatch(/Invalid arguments/)
  })

  it("every definition has a JSON Schema object", () => {
    for (const tool of fixRegistry("pnpm test").definitions()) {
      expect(tool.parameters.type).toBe("object")
      expect(tool.description.length).toBeGreaterThan(10)
    }
  })
})

describe("path confinement", () => {
  const readOf = (path: string) => run(fixRegistry(), "read_file", { path })

  it("reads inside the root", async () => {
    expect(await readOf("README.md")).toEqual({
      content: "hello\n",
      isError: false,
    })
    expect((await readOf("./src/../README.md")).content).toBe("hello\n")
  })

  it("refuses .. and absolute paths that leave the root", async () => {
    for (const path of [
      "../outside/secret.txt",
      "src/../../outside/secret.txt",
      join(outside, "secret.txt"),
      "/etc/passwd",
    ]) {
      const output = await readOf(path)

      expect(output.isError, path).toBe(true)
      expect(output.content).not.toContain("needle")
    }
  })

  it("accepts an absolute path that is inside the root", async () => {
    expect((await readOf(join(root, "README.md"))).content).toBe("hello\n")
  })

  it("refuses a symlink that points outside (file and directory), for read and write", async () => {
    symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"))
    symlinkSync(outside, join(root, "linkdir"))
    const registry = fixRegistry()

    for (const path of ["link.txt", "linkdir/secret.txt"]) {
      expect((await run(registry, "read_file", { path })).isError, path).toBe(
        true,
      )
    }

    for (const path of ["link.txt", "linkdir/new.txt", "linkdir/sub/new.txt"]) {
      expect(
        (await run(registry, "write_file", { path, content: "pwn" })).isError,
        path,
      ).toBe(true)
    }

    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe(
      "needle outside\n",
    )
    expect(existsSync(join(outside, "new.txt"))).toBe(false)
    expect(
      (
        await run(registry, "edit_file", {
          path: "link.txt",
          old_string: "needle",
          new_string: "x",
        })
      ).isError,
    ).toBe(true)
  })

  it("a symlink inside the root can be read but never written through", async () => {
    symlinkSync(join(root, "README.md"), join(root, "alias.md"))
    const registry = fixRegistry()

    expect(
      (await run(registry, "read_file", { path: "alias.md" })).content,
    ).toBe("hello\n")
    expect(
      (await run(registry, "write_file", { path: "alias.md", content: "x" }))
        .isError,
    ).toBe(true)
    expect(readFileSync(join(root, "README.md"), "utf8")).toBe("hello\n")
  })

  it("refuses .git/** and sensitive files for read and write", async () => {
    const registry = fixRegistry()

    for (const path of [
      ".git/config",
      "src/../.git/HEAD",
      ".env",
      ".env.production",
      ".gitattributes",
      "deploy/id_rsa",
      "ci.pem",
    ]) {
      expect((await run(registry, "read_file", { path })).isError, path).toBe(
        true,
      )
      expect(
        (await run(registry, "write_file", { path, content: "x" })).isError,
        path,
      ).toBe(true)
    }

    expect(existsSync(join(root, ".gitattributes"))).toBe(false)
    expect(existsSync(join(root, ".env.production"))).toBe(false)
    expect(readFileSync(join(root, ".env"), "utf8")).toBe("NEEDLE_SECRET=1\n")
  })

  it("refuses a path with a NUL byte", async () => {
    expect((await readOf("a\0b")).isError).toBe(true)
  })

  it("does not accept a sibling directory sharing the root's prefix", async () => {
    mkdirSync(`${root}-evil`)
    writeFileSync(join(`${root}-evil`, "x.txt"), "evil")

    expect((await readOf("../clone-evil/x.txt")).isError).toBe(true)
  })
})

describe("read_file", () => {
  it("caps at 200 KB and says it was truncated", async () => {
    writeFileSync(join(root, "big.txt"), "a".repeat(300 * 1024))
    const output = await run(fixRegistry(), "read_file", { path: "big.txt" })

    expect(output.isError).toBe(false)
    expect(output.content.startsWith("a".repeat(200 * 1024))).toBe(true)
    expect(output.content.length).toBeLessThan(200 * 1024 + 100)
    expect(output.content).toMatch(/truncated/)
  })

  it("missing file and directory are errors, not crashes", async () => {
    expect(
      (await run(fixRegistry(), "read_file", { path: "nope" })).isError,
    ).toBe(true)
    expect(
      (await run(fixRegistry(), "read_file", { path: "src" })).isError,
    ).toBe(true)
  })
})

describe("grep", () => {
  it("finds matches as path:line:text, skipping .git, node_modules and sensitive files", async () => {
    const output = await run(fixRegistry(), "grep", { pattern: "needle" })

    expect(output.content.split("\n").sort()).toEqual([
      "src/a.ts:2:const needle = 2",
      "src/b.ts:1:const needle = 3",
    ])
  })

  it("supports a sub-path, a single file, ignore_case and no matches", async () => {
    const registry = fixRegistry()

    expect(
      (await run(registry, "grep", { pattern: "NEEDLE", path: "src/b.ts" }))
        .content,
    ).toBe("No matches.")
    expect(
      (
        await run(registry, "grep", {
          pattern: "NEEDLE",
          path: "src/b.ts",
          ignore_case: true,
        })
      ).content,
    ).toBe("src/b.ts:1:const needle = 3")
  })

  it("does not follow symlinks out of the root, and refuses a path outside", async () => {
    symlinkSync(outside, join(root, "linkdir"))
    const registry = fixRegistry()

    expect((await run(registry, "grep", { pattern: "outside" })).content).toBe(
      "No matches.",
    )
    expect(
      (await run(registry, "grep", { pattern: "needle", path: "linkdir" }))
        .isError,
    ).toBe(true)
    expect(
      (await run(registry, "grep", { pattern: "needle", path: ".." })).isError,
    ).toBe(true)
  })

  it("caps at 200 matches", async () => {
    writeFileSync(join(root, "many.txt"), "hit\n".repeat(500))
    const output = await run(fixRegistry(), "grep", {
      pattern: "hit",
      path: "many.txt",
    })

    expect(output.content.split("\n")).toHaveLength(201) // 200 + notice
    expect(output.content).toMatch(/truncated at 200/)
  })

  it("an invalid regex is an error", async () => {
    expect((await run(fixRegistry(), "grep", { pattern: "(" })).isError).toBe(
      true,
    )
  })

  it("skips binary files", async () => {
    writeFileSync(join(root, "bin.dat"), Buffer.from([0, 1, 2, 110, 101, 101]))

    expect(
      (await run(fixRegistry(), "grep", { pattern: "nee", path: "bin.dat" }))
        .content,
    ).toBe("No matches.")
  })
})

describe("glob", () => {
  it("matches *, ** and ?, ignoring .git, node_modules and sensitive files", async () => {
    const registry = fixRegistry()
    const list = async (pattern: string) =>
      (await run(registry, "glob", { pattern })).content.split("\n").sort()

    expect(await list("src/*.ts")).toEqual(["src/a.ts", "src/b.ts"])
    expect(await list("**/*.ts")).toEqual(["src/a.ts", "src/b.ts"])
    expect(await list("*.ts")).toEqual(["src/a.ts", "src/b.ts"])
    expect(await list("src/?.ts")).toEqual(["src/a.ts", "src/b.ts"])
    expect(await list("**/*")).not.toContain(".env")
    expect((await list("**/*")).join()).not.toMatch(/\.git\/|node_modules/)
    expect(await list("*.nothing")).toEqual(["No files."])
  })

  it("refuses patterns that leave the root", async () => {
    for (const pattern of ["../*", "/etc/*", "src/../../*"]) {
      expect((await run(fixRegistry(), "glob", { pattern })).isError).toBe(true)
    }
  })

  it("caps at 500 paths", async () => {
    mkdirSync(join(root, "many"))

    for (let index = 0; index < 600; index++) {
      writeFileSync(join(root, "many", `f${index}.txt`), "")
    }

    const output = await run(fixRegistry(), "glob", { pattern: "many/*.txt" })

    expect(output.content.split("\n")).toHaveLength(501)
    expect(output.content).toMatch(/truncated at 500/)
  })
})

describe("edit_file", () => {
  it("replaces an exact, unique string", async () => {
    const output = await run(fixRegistry(), "edit_file", {
      path: "src/a.ts",
      old_string: "a = 1",
      new_string: "a = 42",
    })

    expect(output.isError).toBe(false)
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toBe(
      "export const a = 42\nconst needle = 2\n",
    )
  })

  it("errors when the string is missing, ambiguous (unless replace_all) or empty", async () => {
    const registry = fixRegistry()
    writeFileSync(join(root, "dup.txt"), "x x x")
    const edit = (args: Record<string, unknown>) =>
      run(registry, "edit_file", { path: "dup.txt", new_string: "y", ...args })

    expect((await edit({ old_string: "zzz" })).isError).toBe(true)
    expect((await edit({ old_string: "x" })).isError).toBe(true)
    expect((await edit({ old_string: "" })).isError).toBe(true)
    expect(readFileSync(join(root, "dup.txt"), "utf8")).toBe("x x x")
    expect((await edit({ old_string: "x", replace_all: true })).isError).toBe(
      false,
    )
    expect(readFileSync(join(root, "dup.txt"), "utf8")).toBe("y y y")
  })

  it("does not create files", async () => {
    const output = await run(fixRegistry(), "edit_file", {
      path: "ghost.txt",
      old_string: "a",
      new_string: "b",
    })

    expect(output.isError).toBe(true)
    expect(existsSync(join(root, "ghost.txt"))).toBe(false)
  })
})

describe("write_file", () => {
  it("creates files and missing parent directories inside the root", async () => {
    const output = await run(fixRegistry(), "write_file", {
      path: "new/deep/file.ts",
      content: "x\n",
    })

    expect(output.isError).toBe(false)
    expect(readFileSync(join(root, "new/deep/file.ts"), "utf8")).toBe("x\n")
  })

  it("refuses oversized content and directories", async () => {
    const registry = fixRegistry()

    expect(
      (
        await run(registry, "write_file", {
          path: "big.txt",
          content: "a".repeat(600 * 1024),
        })
      ).isError,
    ).toBe(true)
    expect(existsSync(join(root, "big.txt"))).toBe(false)
    expect(
      (await run(registry, "write_file", { path: "src", content: "x" }))
        .isError,
    ).toBe(true)
  })
})

describe("run_tests", () => {
  const testsIn = (command: string, extra = {}) =>
    run(fixRegistry(command, extra), "run_tests", {})

  it("runs exactly the configured command in the clone, with no shell", async () => {
    writeFileSync(join(root, "marker"), "")
    const output = await testsIn("ls marker")

    expect(output.isError).toBe(false)
    expect(output.content).toBe("exit code 0\nmarker\n")
  })

  it("reports a failing exit code with the output", async () => {
    const output = await testsIn("ls definitely-missing-file")

    expect(output.content).toMatch(/^exit code [1-9]/)
    expect(output.content).toMatch(/definitely-missing-file/)
  })

  it("arguments from the model are ignored (the command is fixed)", async () => {
    const output = await run(fixRegistry("echo fixed"), "run_tests", {
      command: "rm -rf /",
    })

    expect(output.content).toBe("exit code 0\nfixed\n")
  })

  it("does not pass the process environment (keys) to the command", async () => {
    process.env.LLM_API_KEY = "sk-super-secret"

    try {
      expect((await testsIn("env")).content).not.toContain("sk-super-secret")
    } finally {
      delete process.env.LLM_API_KEY
    }
  })

  it("truncates long output to its tail", async () => {
    writeFileSync(join(root, "big.txt"), "line\n".repeat(50_000))
    const output = await testsIn("cat big.txt")

    expect(output.content.length).toBeLessThan(21 * 1024)
  })

  it("a missing program or a timeout is reported, not thrown", async () => {
    expect((await testsIn("no-such-program-xyz")).content).toMatch(
      /did not complete/,
    )
    expect((await testsIn("sleep 5", { testTimeoutMs: 100 })).content).toMatch(
      /did not complete/,
    )
  })
})

describe("logs tools", () => {
  it("forward validated arguments to logs-mcp and return its (masked) text", async () => {
    const registry = triageRegistry()
    const search = createToolRegistry({
      policy: triagePolicy,
      root,
      callLogsTool: async (name, args) => {
        calls.push({ name, args })

        return "masked line"
      },
    })

    expect(
      await run(search, "search_logs", {
        query: "boom",
        since: "1h",
        limit: 5,
      }),
    ).toEqual({ content: "masked line", isError: false })
    expect(calls).toEqual([
      { name: "search_logs", args: { query: "boom", since: "1h", limit: 5 } },
    ])
    expect((await run(search, "error_summary", {})).isError).toBe(false)
    expect((await run(search, "search_logs", { limit: 100_000 })).isError).toBe(
      true,
    ) // validated before the call
    expect(calls).toHaveLength(2)
    expect(registry).toBeDefined()
  })

  it("a failing logs service becomes an error output", async () => {
    const registry = createToolRegistry({
      policy: triagePolicy,
      root,
      callLogsTool: async () => {
        throw new Error("down")
      },
    })

    expect((await run(registry, "error_summary", {})).isError).toBe(true)
  })
})
