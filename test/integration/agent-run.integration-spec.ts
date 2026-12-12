import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"

import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import { AskTriageUseCase } from "@/domain/agent/application/use-cases/ask-triage"
import { CancelRunUseCase } from "@/domain/agent/application/use-cases/cancel-run"
import { CheckBudgetUseCase } from "@/domain/agent/application/use-cases/check-budget"
import { RecordSpendUseCase } from "@/domain/agent/application/use-cases/record-spend"
import {
  RunAgentUseCase,
  RunEvent,
} from "@/domain/agent/application/use-cases/run-agent"
import { StartNewSessionUseCase } from "@/domain/agent/application/use-cases/start-new-session"
import { HttpAgentGateway } from "@/infra/worker/http-agent-gateway"
import { createWorkerServer } from "@/infra/worker/server"

import { FakeLlmProvider, fakePrices } from "../helpers/fake-llm-provider"
import { InMemorySessionRepository } from "../repositories/in-memory-session-repository"
import { InMemorySpendRepository } from "../repositories/in-memory-spend-repository"

let directory: string
let server: ReturnType<typeof createWorkerServer>
let url: string
let sessions: InMemorySessionRepository
let spend: InMemorySpendRepository
let runCalls = 0
let provider: FakeLlmProvider

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-run-"))
  mkdirSync(join(directory, "repo"))
  provider = new FakeLlmProvider()
  server = createWorkerServer({
    repoPath: join(directory, "repo"),
    provider,
    prices: fakePrices,
    dataDir: join(directory, "data"),
    maxBudgetUsd: 0.5,
    timeoutMs: 20_000,
    maxConcurrent: 3,
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
  })
  rmSync(directory, { recursive: true, force: true })
})

beforeEach(() => {
  sessions = new InMemorySessionRepository()
  spend = new InMemorySpendRepository()
  runCalls = 0
  provider.requests.length = 0
})

const limits = { maxPerRequestUsd: 0.5, maxPerDayUsd: 5 }
const clock = { now: () => new Date() }
const countingFetch: typeof fetch = (input, init) => {
  if (String(input).endsWith("/run")) {
    runCalls++
  }

  return fetch(input, init)
}

function build(
  workerUrl = url,
  fetchImplementation: typeof fetch = countingFetch,
) {
  const activeRuns = new ActiveRuns()
  const gateway = new HttpAgentGateway(workerUrl, fetchImplementation)
  const runAgent = new RunAgentUseCase(
    activeRuns,
    gateway,
    sessions,
    new CheckBudgetUseCase(spend, limits, clock),
    new RecordSpendUseCase(spend, clock),
    clock,
  )

  return {
    triage: new AskTriageUseCase(runAgent),
    cancel: new CancelRunUseCase(activeRuns, gateway),
    startNewSession: new StartNewSessionUseCase(sessions),
  }
}

const collect = async (generator: AsyncGenerator<RunEvent>) => {
  const events: RunEvent[] = []

  for await (const event of generator) {
    events.push(event)
  }

  return events
}
const lastRequest = () => provider.requests.at(-1)!
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("triage", () => {
  it("answers, saves the thread session and adds the spend", async () => {
    const { triage } = build()
    const events = await collect(
      triage.execute({ chatId: 1, threadId: 0, prompt: "what happened?" }),
    )

    expect(events.map((event) => event.kind)).toEqual([
      "init",
      "text",
      "result",
    ])
    expect(lastRequest().messages).toEqual([
      { role: "user", text: "what happened?" },
    ])
    expect((await sessions.find(1, 0))?.claudeSessionId).toMatch(
      /^[0-9a-f-]{36}$/,
    )
    expect(await spend.totalForDay(new Date())).toBeCloseTo(0.001, 6)
  })

  it("the next message resumes the same session; /new starts a new one", async () => {
    const { triage, startNewSession } = build()
    await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "first" }))
    const id = (await sessions.find(1, 0))!.claudeSessionId
    await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "second" }))

    expect(lastRequest().messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ])
    expect((await sessions.find(1, 0))!.claudeSessionId).toBe(id)

    await startNewSession.execute({ chatId: 1, threadId: 0 })

    expect(await sessions.find(1, 0)).toBeNull()

    await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "third" }))

    expect(lastRequest().messages).toHaveLength(1) // fresh conversation
    expect((await sessions.find(1, 0))!.claudeSessionId).not.toBe(id)
  })

  it("each thread has its own session, and /new in one does not affect the other", async () => {
    const { triage, startNewSession } = build()
    await collect(triage.execute({ chatId: 1, threadId: 10, prompt: "a" }))
    await collect(triage.execute({ chatId: 1, threadId: 20, prompt: "b" }))
    const first = (await sessions.find(1, 10))!.claudeSessionId
    const second = (await sessions.find(1, 20))!.claudeSessionId

    expect(first).not.toBe(second)

    await startNewSession.execute({ chatId: 1, threadId: 10 })

    expect(await sessions.find(1, 10)).toBeNull()
    expect((await sessions.find(1, 20))!.claudeSessionId).toBe(second)
  })
})

describe("budget", () => {
  it("refuses without calling the worker when the day is over", async () => {
    await spend.add(5, new Date())
    const events = await collect(
      build().triage.execute({ chatId: 1, threadId: 0, prompt: "x" }),
    )

    expect(events).toEqual([
      {
        kind: "refused",
        reason: "DAILY_LIMIT_REACHED",
        spentToday: 5,
        limitUsd: 5,
      },
    ])
    expect(runCalls).toBe(0)
  })

  it("limits the call cap to what is left of the day", async () => {
    await spend.add(4.8, new Date())
    // each model turn costs US$ 0.2 and the cap is what is left (0.2): one turn
    const events = await collect(
      build().triage.execute({ chatId: 1, threadId: 0, prompt: "spend" }),
    )

    expect(events.at(-1)).toMatchObject({
      kind: "result",
      ok: false,
      error: "error_max_budget_usd",
    })
    expect(provider.requests.length).toBeLessThan(3) // not the 0.5 of the worker cap
  })
})

describe("concurrency and cancellation", () => {
  it("does not accept another question in the same thread while one runs, but accepts another thread", async () => {
    const { triage, cancel } = build()
    const slow = collect(
      triage.execute({ chatId: 1, threadId: 1, prompt: "sleep" }),
    )
    await sleep(400)

    expect(
      await collect(triage.execute({ chatId: 1, threadId: 1, prompt: "x" })),
    ).toEqual([{ kind: "busy" }])
    expect(
      (
        await collect(triage.execute({ chatId: 1, threadId: 2, prompt: "x" }))
      ).at(-1),
    ).toMatchObject({ kind: "result", ok: true })

    await cancel.execute({ chatId: 1, threadId: 1 })
    await slow
  })

  it("/cancel interrupts the run, the stream ends as cancelled and the thread is free", async () => {
    const { triage, cancel } = build()
    const slow = collect(
      triage.execute({ chatId: 1, threadId: 0, prompt: "sleep" }),
    )
    await sleep(400)

    expect(await cancel.execute({ chatId: 1, threadId: 0 })).toBe(true)
    expect((await slow).at(-1)).toMatchObject({
      kind: "result",
      ok: false,
      error: "cancelled",
    })
    expect(await cancel.execute({ chatId: 1, threadId: 0 })).toBe(false) // nothing else running
    expect(
      (
        await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "x" }))
      ).at(-1),
    ).toMatchObject({ ok: true })
  })
})

describe("worker down", () => {
  it("reports the agent as unavailable and frees the thread", async () => {
    const { triage } = build("http://127.0.0.1:1")

    expect(
      await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "x" })),
    ).toEqual([{ kind: "unavailable" }])
    expect(
      await collect(triage.execute({ chatId: 1, threadId: 0, prompt: "x" })),
    ).toEqual([{ kind: "unavailable" }])
  })
})
