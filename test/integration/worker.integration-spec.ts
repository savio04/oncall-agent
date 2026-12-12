import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { AgentEvent } from "@/domain/agent/application/gateways/agent-gateway"
import { createWorkerServer } from "@/infra/worker/server"

import { createFakeClaude } from "../helpers/fake-claude"

const validCloneId = "0123456789ab"
let directory: string
let repo: string
let workspaces: string
let server: ReturnType<typeof createWorkerServer>
let base: string

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-worker-"))
  repo = join(directory, "repo")
  mkdirSync(repo)
  workspaces = join(directory, "ws")
  mkdirSync(join(workspaces, validCloneId), { recursive: true })
  server = createWorkerServer({
    repoPath: repo,
    workspacesDir: workspaces,
    testCommand: "pnpm test",
    maxBudgetUsd: 0.5,
    timeoutMs: 20_000,
    claudeBin: createFakeClaude(directory),
    maxConcurrent: 1,
    logsMcpUrl: "http://logs-mcp:8081/mcp",
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
  })
  rmSync(directory, { recursive: true, force: true })
})

const post = (path: string, body: unknown, signal?: AbortSignal) =>
  fetch(base + path, {
    method: "POST",
    body: JSON.stringify(body),
    signal: signal ?? null,
  })
const events = async (response: Response): Promise<AgentEvent[]> =>
  (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AgentEvent)
const echo = (list: AgentEvent[]) =>
  JSON.parse((list[1] as { text: string }).text) as {
    argv: string[]
    cwd: string
    prompt: string
  }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("worker HTTP", () => {
  it("POST /run returns NDJSON with the events and the run id", async () => {
    const response = await post("/run", {
      mode: "triage",
      prompt: "what happened?",
    })

    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("application/x-ndjson")
    expect(response.headers.get("x-run-id")).toMatch(/^[0-9a-f-]{36}$/)

    const list = await events(response)

    expect(list.map((event) => event.kind)).toEqual(["init", "text", "result"])
    expect(list.at(-1)).toMatchObject({ ok: true, costUsd: 0.001 })
  })

  it("the policy and the directory come from the worker, not from the caller", async () => {
    const { argv, cwd, prompt } = echo(
      await events(await post("/run", { mode: "triage", prompt: "x" })),
    )

    expect(cwd).toBe(repo)
    expect(prompt).toBe("x")
    expect(argv[argv.indexOf("--tools") + 1]).toBe("Read,Grep,Glob")
    expect(argv).not.toContain("--dangerously-skip-permissions")
  })

  it("rejects fields that would try to change cwd, tools or mode", async () => {
    expect(
      (await post("/run", { mode: "triage", prompt: "x", cwd: "/" })).status,
    ).toBe(400)
    expect(
      (await post("/run", { mode: "triage", prompt: "x", tools: ["Bash"] }))
        .status,
    ).toBe(400)
    expect((await post("/run", { mode: "fix", prompt: "x" })).status).toBe(400) // no cloneId
    expect((await post("/run", { mode: "triage", prompt: "" })).status).toBe(
      400,
    )
    expect(
      (
        await post("/run", {
          mode: "triage",
          prompt: "x",
          resumeId: "not-uuid",
        })
      ).status,
    ).toBe(400)
  })

  it("the caller may lower the cost cap but not raise it", async () => {
    const cap = async (maxBudgetUsd?: number) => {
      const { argv } = echo(
        await events(
          await post("/run", {
            mode: "triage",
            prompt: "x",
            ...(maxBudgetUsd ? { maxBudgetUsd } : {}),
          }),
        ),
      )

      return argv[argv.indexOf("--max-budget-usd") + 1]
    }

    expect(await cap()).toBe("0.5")
    expect(await cap(0.1)).toBe("0.1")
    expect(await cap(100)).toBe("0.5")
  })

  it("resumes the session with a valid resumeId", async () => {
    const id = "22222222-2222-4222-8222-222222222222"
    const { argv } = echo(
      await events(
        await post("/run", { mode: "triage", prompt: "x", resumeId: id }),
      ),
    )

    expect(argv[argv.indexOf("--resume") + 1]).toBe(id)
  })

  it("POST /cancel interrupts the run and the stream ends with 'cancelled'", async () => {
    const response = await post("/run", { mode: "triage", prompt: "sleep" })
    const runId = response.headers.get("x-run-id")!
    const reading = events(response)
    await sleep(300)

    expect((await post("/cancel", { runId })).status).toBe(200)
    expect((await reading).at(-1)).toMatchObject({
      kind: "result",
      ok: false,
      error: "cancelled",
    })
    expect((await post("/cancel", { runId })).status).toBe(404)
  })

  it("if the client disconnects, the claude process is killed", async () => {
    const abort = new AbortController()
    const response = await post(
      "/run",
      { mode: "triage", prompt: "sleep" },
      abort.signal,
    )
    await response.body!.getReader().read() // receives the init
    await sleep(300)
    const pid = Number(readFileSync(join(directory, "pid"), "utf8"))

    expect(() => process.kill(pid, 0)).not.toThrow() // alive

    abort.abort()
    await sleep(800)

    expect(() => process.kill(pid, 0)).toThrow() // dead
  })

  it("limits concurrent runs (429)", async () => {
    const abort = new AbortController()
    const first = await post(
      "/run",
      { mode: "triage", prompt: "sleep" },
      abort.signal,
    )
    await first.body!.getReader().read()

    expect((await post("/run", { mode: "triage", prompt: "x" })).status).toBe(
      429,
    )

    abort.abort()
    await sleep(500)
    const free = await post("/run", { mode: "triage", prompt: "x" })

    expect(free.status).toBe(200)
    await free.text() // consumes the stream to free the slot
  })

  it("healthz, unknown route and a body that is not JSON", async () => {
    expect((await fetch(base + "/healthz")).status).toBe(200)
    expect((await fetch(base + "/other")).status).toBe(404)
    expect(
      (await fetch(base + "/run", { method: "POST", body: "this is not json" }))
        .status,
    ).toBe(400)
  })
})

describe("worker HTTP (fix mode)", () => {
  const argvOf = async (body: unknown) => {
    const { argv, cwd } = echo(await events(await post("/run", body)))

    return { argv, cwd }
  }
  const valueOf = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1]

  it("uses the clone as cwd and the fix policy, with Bash only for the exact test command", async () => {
    const { argv, cwd } = await argvOf({
      mode: "fix",
      prompt: "fix it",
      cloneId: validCloneId,
    })

    expect(cwd).toBe(realpathSync(join(workspaces, validCloneId)))
    expect(cwd).not.toBe(repo)
    expect(valueOf(argv, "--tools")).toBe("Read,Grep,Glob,Edit,Write,Bash")

    const allowed = valueOf(argv, "--allowedTools")!.split(",")

    expect(allowed).toContain("Edit")
    expect(allowed).toContain("Write")
    expect(allowed).toContain("Bash(pnpm test)")
    expect(allowed).not.toContain("Bash")
    expect(valueOf(argv, "--disallowedTools")).toContain("Edit(.git/**)")
    expect(argv).not.toContain("--dangerously-skip-permissions")
  })

  it("without a test command there is no Bash", async () => {
    const other = createWorkerServer({
      repoPath: repo,
      workspacesDir: workspaces,
      maxBudgetUsd: 0.5,
      timeoutMs: 20_000,
      claudeBin: createFakeClaude(directory),
    })
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve))

    try {
      const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/run`
      const response = await fetch(url, {
        method: "POST",
        body: JSON.stringify({
          mode: "fix",
          prompt: "x",
          cloneId: validCloneId,
        }),
      })
      const { argv } = echo(await events(response))

      expect(valueOf(argv, "--tools")).toBe("Read,Grep,Glob,Edit,Write")
      expect(valueOf(argv, "--allowedTools")).not.toContain("Bash")
    } finally {
      await new Promise((resolve) => {
        other.closeAllConnections()
        other.close(resolve)
      })
    }
  })

  it("invalid or nonexistent cloneId -> 400", async () => {
    const invalid = [
      "../x",
      "../repo",
      `${validCloneId}/../${validCloneId}`,
      `${validCloneId}/.`,
      "..",
      "0123456789AB",
      "0123456789a",
      "0123456789abc",
      "ffffffffffff",
      "/etc",
      "",
    ]

    for (const cloneId of invalid) {
      expect(
        (await post("/run", { mode: "fix", prompt: "x", cloneId })).status,
        cloneId,
      ).toBe(400)
    }
  })

  it("a clone that is a file or a symlink outside -> 400; a symlink inside is accepted", async () => {
    writeFileSync(join(workspaces, "aaaaaaaaaaaa"), "x")
    symlinkSync(repo, join(workspaces, "bbbbbbbbbbbb"))
    symlinkSync(
      join(workspaces, validCloneId),
      join(workspaces, "cccccccccccc"),
    )

    expect(
      (
        await post("/run", {
          mode: "fix",
          prompt: "x",
          cloneId: "aaaaaaaaaaaa",
        })
      ).status,
    ).toBe(400)
    expect(
      (
        await post("/run", {
          mode: "fix",
          prompt: "x",
          cloneId: "bbbbbbbbbbbb",
        })
      ).status,
    ).toBe(400)

    const inside = await post("/run", {
      mode: "fix",
      prompt: "x",
      cloneId: "cccccccccccc",
    })

    expect(inside.status).toBe(200)
    await inside.text() // consumes the stream (maxConcurrent = 1)
  })

  it("without workspacesDir configured -> 400", async () => {
    const other = createWorkerServer({
      repoPath: repo,
      maxBudgetUsd: 0.5,
      timeoutMs: 20_000,
      claudeBin: createFakeClaude(directory),
    })
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve))

    try {
      const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/run`
      const response = await fetch(url, {
        method: "POST",
        body: JSON.stringify({
          mode: "fix",
          prompt: "x",
          cloneId: validCloneId,
        }),
      })

      expect(response.status).toBe(400)
    } finally {
      await new Promise((resolve) => {
        other.closeAllConnections()
        other.close(resolve)
      })
    }
  })

  it("rejects extra fields in fix (cwd, tools, policy)", async () => {
    for (const extra of [
      { cwd: "/" },
      { tools: ["Bash"] },
      { policy: {} },
      { repoPath: "/" },
    ]) {
      expect(
        (
          await post("/run", {
            mode: "fix",
            prompt: "x",
            cloneId: validCloneId,
            ...extra,
          })
        ).status,
      ).toBe(400)
    }
  })

  it("cloneId is not accepted in triage", async () => {
    expect(
      (
        await post("/run", {
          mode: "triage",
          prompt: "x",
          cloneId: validCloneId,
        })
      ).status,
    ).toBe(400)
  })

  it("maxBudgetUsd in fix can only lower", async () => {
    expect(
      valueOf(
        (
          await argvOf({
            mode: "fix",
            prompt: "x",
            cloneId: validCloneId,
            maxBudgetUsd: 100,
          })
        ).argv,
        "--max-budget-usd",
      ),
    ).toBe("0.5")
    expect(
      valueOf(
        (
          await argvOf({
            mode: "fix",
            prompt: "x",
            cloneId: validCloneId,
            maxBudgetUsd: 0.2,
          })
        ).argv,
        "--max-budget-usd",
      ),
    ).toBe("0.2")
  })
})
