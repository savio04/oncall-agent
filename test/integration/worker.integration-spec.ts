import {
  mkdirSync,
  existsSync,
  mkdtempSync,
  readFileSync,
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

import { FakeLlmProvider, fakePrices } from "../helpers/fake-llm-provider"

const validCloneId = "0123456789ab"
let directory: string
let repo: string
let workspaces: string
let server: ReturnType<typeof createWorkerServer>
let base: string
let provider: FakeLlmProvider
const base2 = () => ({
  provider,
  prices: fakePrices,
  dataDir: join(directory, "data"),
})

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-worker-"))
  repo = join(directory, "repo")
  mkdirSync(repo)
  workspaces = join(directory, "ws")
  mkdirSync(join(workspaces, validCloneId), { recursive: true })
  provider = new FakeLlmProvider()
  server = createWorkerServer({
    ...base2(),
    repoPath: repo,
    workspacesDir: workspaces,
    testCommand: "pnpm test",
    maxBudgetUsd: 0.5,
    timeoutMs: 20_000,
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
const lastRequest = () => provider.requests.at(-1)!
const toolNames = () => lastRequest().tools.map((tool) => tool.name)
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
    expect(list.at(-1)).toMatchObject({
      ok: true,
      text: "ok",
      costUsd: 0.001,
      denials: [],
    })
  })

  it("the tools come from the worker's mode policy, not from the caller (triage is read-only)", async () => {
    await events(await post("/run", { mode: "triage", prompt: "x" }))

    expect(lastRequest().messages).toEqual([{ role: "user", text: "x" }])
    expect(toolNames()).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
    ])
    expect(lastRequest().system).toMatch(/DATA/)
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
    // each model turn costs US$ 0.2: cap 0.5 -> 3 turns, 0.1 -> 1 turn
    const turns = async (maxBudgetUsd?: number) => {
      const before = provider.requests.length
      const list = await events(
        await post("/run", {
          mode: "triage",
          prompt: "spend",
          ...(maxBudgetUsd ? { maxBudgetUsd } : {}),
        }),
      )

      expect(list.at(-1)).toMatchObject({
        ok: false,
        error: "error_max_budget_usd",
      })

      return provider.requests.length - before
    }

    expect(await turns()).toBe(3)
    expect(await turns(0.1)).toBe(1)
    expect(await turns(100)).toBe(3)
  })

  it("a new session id is stored and resumed: the next run sees the earlier conversation", async () => {
    const first = await events(
      await post("/run", { mode: "triage", prompt: "first" }),
    )
    const id = (first[0] as { sessionId: string }).sessionId

    expect(id).toMatch(/^[0-9a-f-]{36}$/)

    const second = await events(
      await post("/run", { mode: "triage", prompt: "second", resumeId: id }),
    )

    expect(second[0]).toEqual({ kind: "init", sessionId: id })
    expect(lastRequest().messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ])
  })

  it("an unknown resumeId starts a conversation under that id", async () => {
    const id = "22222222-2222-4222-8222-222222222222"
    const list = await events(
      await post("/run", { mode: "triage", prompt: "x", resumeId: id }),
    )

    expect(list[0]).toEqual({ kind: "init", sessionId: id })
    expect(lastRequest().messages).toHaveLength(1)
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

  it("if the client disconnects, the loop is aborted", async () => {
    const abort = new AbortController()
    const response = await post(
      "/run",
      { mode: "triage", prompt: "sleep" },
      abort.signal,
    )
    await response.body!.getReader().read() // receives the init
    await sleep(300)
    const request = lastRequest()

    expect(request.aborted()).toBe(false) // the model call is pending

    abort.abort()
    await sleep(800)

    expect(request.aborted()).toBe(true)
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
  const otherServer = async (extra: Record<string, unknown>) => {
    const other = createWorkerServer({
      ...base2(),
      repoPath: repo,
      maxBudgetUsd: 0.5,
      timeoutMs: 20_000,
      ...extra,
    })
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve))

    return {
      url: `http://127.0.0.1:${(other.address() as AddressInfo).port}/run`,
      close: () =>
        new Promise((resolve) => {
          other.closeAllConnections()
          other.close(resolve)
        }),
    }
  }

  it("uses the clone as the only writable place and the fix tools, with run_tests only for the configured command", async () => {
    await events(
      await post("/run", {
        mode: "fix",
        prompt: "edit it",
        cloneId: validCloneId,
      }),
    )

    expect(toolNames()).toEqual([
      "read_file",
      "grep",
      "glob",
      "list_log_sources",
      "search_logs",
      "error_summary",
      "edit_file",
      "write_file",
      "run_tests",
    ])
    expect(
      readFileSync(join(workspaces, validCloneId, "new.txt"), "utf8"),
    ).toBe("new content\n")
    expect(existsSync(join(repo, "new.txt"))).toBe(false)
  })

  it("without a test command there is no run_tests", async () => {
    const other = await otherServer({ workspacesDir: workspaces })

    try {
      const response = await fetch(other.url, {
        method: "POST",
        body: JSON.stringify({
          mode: "fix",
          prompt: "x",
          cloneId: validCloneId,
        }),
      })
      await events(response)

      expect(toolNames()).toContain("write_file")
      expect(toolNames()).not.toContain("run_tests")
    } finally {
      await other.close()
    }
  })

  it("a tool outside the mode's list is refused, shown to the model and listed in denials (triage cannot write)", async () => {
    const list = await events(
      await post("/run", { mode: "triage", prompt: "edit it" }),
    )
    // the scripted model asks for write_file in triage
    const result = list.at(-1) as Extract<AgentEvent, { kind: "result" }>

    expect(result).toMatchObject({ ok: true, denials: ["write_file"] })
    expect(existsSync(join(repo, "new.txt"))).toBe(false)
    expect(JSON.stringify(lastRequest().messages)).toContain(
      "tool not available",
    )
  })

  it("a sensitive file (.env) cannot be written even in fix mode", async () => {
    await events(
      await post("/run", {
        mode: "fix",
        prompt: "secret",
        cloneId: validCloneId,
      }),
    )

    expect(existsSync(join(workspaces, validCloneId, ".env"))).toBe(false)
    expect(JSON.stringify(lastRequest().messages)).toContain(
      "Access to this file is not allowed",
    )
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
    const other = await otherServer({})

    try {
      const response = await fetch(other.url, {
        method: "POST",
        body: JSON.stringify({
          mode: "fix",
          prompt: "x",
          cloneId: validCloneId,
        }),
      })

      expect(response.status).toBe(400)
    } finally {
      await other.close()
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
    const turns = async (maxBudgetUsd: number) => {
      const before = provider.requests.length
      await events(
        await post("/run", {
          mode: "fix",
          prompt: "spend",
          cloneId: validCloneId,
          maxBudgetUsd,
        }),
      )

      return provider.requests.length - before
    }

    expect(await turns(100)).toBe(3) // capped by the worker at 0.5
    expect(await turns(0.2)).toBe(1)
  })

  it("fix never resumes or stores a session", async () => {
    const id = "33333333-3333-4333-8333-333333333333"
    await events(
      await post("/run", {
        mode: "fix",
        prompt: "x",
        cloneId: validCloneId,
        resumeId: id,
      }),
    )

    expect(lastRequest().messages).toHaveLength(1)
    expect(existsSync(join(directory, "data", "sessions", `${id}.json`))).toBe(
      false,
    )
  })
})
