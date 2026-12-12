import { beforeEach, describe, expect, it } from "vitest"

import { CancelRunUseCase } from "@/domain/agent/application/use-cases/cancel-run"
import { AskTriageUseCase } from "@/domain/agent/application/use-cases/ask-triage"
import { CheckBudgetUseCase } from "@/domain/agent/application/use-cases/check-budget"
import { RecordSpendUseCase } from "@/domain/agent/application/use-cases/record-spend"
import {
  RunAgentUseCase,
  RunEvent,
} from "@/domain/agent/application/use-cases/run-agent"
import { StartNewSessionUseCase } from "@/domain/agent/application/use-cases/start-new-session"
import { ActiveRuns } from "@/domain/agent/application/services/active-runs"

import {
  FakeAgentGateway,
  initEvent,
  resultEvent,
} from "../../../helpers/fake-agent-gateway"
import { InMemorySessionRepository } from "../../../repositories/in-memory-session-repository"
import { InMemorySpendRepository } from "../../../repositories/in-memory-spend-repository"

const limits = { maxPerRequestUsd: 0.5, maxPerDayUsd: 5 }
const now = new Date("2026-12-09T12:00:00Z")
const clock = { now: () => now }

let sessions: InMemorySessionRepository
let spend: InMemorySpendRepository
let activeRuns: ActiveRuns
let gateway: FakeAgentGateway
let runAgent: RunAgentUseCase
let askTriage: AskTriageUseCase
let cancelRun: CancelRunUseCase
let startNewSession: StartNewSessionUseCase

function build(fake: FakeAgentGateway) {
  gateway = fake
  runAgent = new RunAgentUseCase(
    activeRuns,
    gateway,
    sessions,
    new CheckBudgetUseCase(spend, limits, clock),
    new RecordSpendUseCase(spend, clock),
    clock,
  )
  askTriage = new AskTriageUseCase(runAgent)
  cancelRun = new CancelRunUseCase(activeRuns, gateway)
}

const collect = async (generator: AsyncGenerator<RunEvent>) => {
  const events: RunEvent[] = []

  for await (const event of generator) {
    events.push(event)
  }

  return events
}

const normal = () =>
  new FakeAgentGateway({
    status: "started",
    runId: "run-1",
    events: [initEvent("sess-1"), resultEvent()],
  })

beforeEach(() => {
  sessions = new InMemorySessionRepository()
  spend = new InMemorySpendRepository()
  activeRuns = new ActiveRuns()
  startNewSession = new StartNewSessionUseCase(sessions)
  build(normal())
})

describe("triage", () => {
  it("answers, saves the thread session and adds the spend", async () => {
    const events = await collect(
      askTriage.execute({ chatId: 1, threadId: 0, prompt: "what happened?" }),
    )

    expect(events.map((event) => event.kind)).toEqual(["init", "result"])
    expect(gateway.requests[0]).toMatchObject({
      mode: "triage",
      prompt: "what happened?",
      maxBudgetUsd: 0.5,
    })
    expect((await sessions.find(1, 0))?.claudeSessionId).toBe("sess-1")
    expect(await spend.totalForDay(now)).toBeCloseTo(0.001, 6)
  })

  it("the next message resumes the same session; /new starts a new one", async () => {
    await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "a" }))
    await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "b" }))

    expect(gateway.requests[0]?.resumeSessionId).toBeUndefined()
    expect(gateway.requests[1]?.resumeSessionId).toBe("sess-1")

    await startNewSession.execute({ chatId: 1, threadId: 0 })

    expect(await sessions.find(1, 0)).toBeNull()

    await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "c" }))

    expect(gateway.requests[2]?.resumeSessionId).toBeUndefined()
  })

  it("each thread has its own session, and /new in one does not affect the other", async () => {
    build(
      new FakeAgentGateway(
        { status: "started", events: [initEvent("s10"), resultEvent()] },
        { status: "started", events: [initEvent("s20"), resultEvent()] },
      ),
    )
    await collect(askTriage.execute({ chatId: 1, threadId: 10, prompt: "a" }))
    await collect(askTriage.execute({ chatId: 1, threadId: 20, prompt: "b" }))

    expect((await sessions.find(1, 10))?.claudeSessionId).toBe("s10")
    expect((await sessions.find(1, 20))?.claudeSessionId).toBe("s20")

    await startNewSession.execute({ chatId: 1, threadId: 10 })

    expect(await sessions.find(1, 10)).toBeNull()
    expect((await sessions.find(1, 20))?.claudeSessionId).toBe("s20")
  })
})

describe("fix mode", () => {
  it("sends the workspace, never resumes and does not save the session", async () => {
    await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "a" }))
    const events = await collect(
      runAgent.execute({
        chatId: 1,
        threadId: 0,
        mode: "fix",
        prompt: "fix it",
        workspaceId: "0123456789ab",
      }),
    )

    expect(events.at(-1)).toMatchObject({ kind: "result", ok: true })
    expect(gateway.requests[1]).toMatchObject({
      mode: "fix",
      workspaceId: "0123456789ab",
    })
    expect(gateway.requests[1]?.resumeSessionId).toBeUndefined()
    expect((await sessions.find(1, 0))?.claudeSessionId).toBe("sess-1")
    expect(await spend.totalForDay(now)).toBeCloseTo(0.002, 6)
  })
})

describe("budget", () => {
  it("refuses without calling the worker when the day is over", async () => {
    await spend.add(5, now)
    const events = await collect(
      askTriage.execute({ chatId: 1, threadId: 0, prompt: "x" }),
    )

    expect(events).toEqual([
      {
        kind: "refused",
        reason: "DAILY_LIMIT_REACHED",
        spentToday: 5,
        limitUsd: 5,
      },
    ])
    expect(gateway.requests).toHaveLength(0)
  })

  it("limits the call cap to what is left of the day", async () => {
    await spend.add(4.8, now)
    await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "x" }))

    expect(gateway.requests[0]?.maxBudgetUsd).toBeCloseTo(0.2)
  })
})

describe("concurrency and cancellation", () => {
  it("does not accept another question in the same thread while one runs, but accepts another thread", async () => {
    const slow = askTriage.execute({ chatId: 1, threadId: 1, prompt: "a" })
    await slow.next() // starts the run and holds the thread

    expect(
      await collect(askTriage.execute({ chatId: 1, threadId: 1, prompt: "x" })),
    ).toEqual([{ kind: "busy" }])
    expect(
      (
        await collect(
          askTriage.execute({ chatId: 1, threadId: 2, prompt: "x" }),
        )
      ).at(-1),
    ).toMatchObject({ kind: "result", ok: true })

    await slow.return(undefined)

    expect(activeRuns.isActive(1, 1)).toBe(false)
  })

  it("cancel asks the worker by run id and reports whether something was running", async () => {
    expect(await cancelRun.execute({ chatId: 1, threadId: 0 })).toBe(false)

    const running = askTriage.execute({ chatId: 1, threadId: 0, prompt: "a" })
    await running.next()

    expect(await cancelRun.execute({ chatId: 1, threadId: 0 })).toBe(true)
    expect(gateway.cancelled).toEqual(["run-1"])
    expect(activeRuns.get(1, 0)?.abort.signal.aborted).toBe(false)

    await running.return(undefined)

    expect(await cancelRun.execute({ chatId: 1, threadId: 0 })).toBe(false)
  })

  it("cancel falls back to the local abort when the worker does not confirm", async () => {
    gateway.cancelResult = false
    const running = askTriage.execute({ chatId: 1, threadId: 0, prompt: "a" })
    await running.next()
    const signal = activeRuns.get(1, 0)!.abort.signal

    expect(await cancelRun.execute({ chatId: 1, threadId: 0 })).toBe(true)
    expect(signal.aborted).toBe(true)

    await running.return(undefined)
  })
})

describe("worker unavailable or busy", () => {
  it("reports unavailable and frees the thread", async () => {
    build(new FakeAgentGateway({ status: "unavailable" }))

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        await collect(
          askTriage.execute({ chatId: 1, threadId: 0, prompt: "x" }),
        ),
      ).toEqual([{ kind: "unavailable" }])
    }
  })

  it("reports busy when the worker answers busy", async () => {
    build(new FakeAgentGateway({ status: "busy" }))

    expect(
      await collect(askTriage.execute({ chatId: 1, threadId: 0, prompt: "x" })),
    ).toEqual([{ kind: "busy" }])
    expect(activeRuns.isActive(1, 0)).toBe(false)
  })
})

describe("ActiveRuns", () => {
  it("begin returns null while the thread is active, and end frees it", () => {
    const runs = new ActiveRuns()
    const run = runs.begin(1, 0)

    expect(run).not.toBeNull()
    expect(runs.begin(1, 0)).toBeNull()
    expect(runs.begin(1, 1)).not.toBeNull()
    expect(runs.get(1, 0)).toBe(run)

    runs.end(1, 0)

    expect(runs.isActive(1, 0)).toBe(false)
    expect(runs.get(1, 0)).toBeNull()
  })
})
