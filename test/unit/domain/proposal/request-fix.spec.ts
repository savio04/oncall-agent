import { describe, expect, it } from "vitest"
import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import { RunEvent } from "@/domain/agent/application/use-cases/run-agent"
import {
  FixEvent,
  RequestFixUseCase,
} from "@/domain/proposal/application/use-cases/request-fix"
import { FakeRunAgent } from "../../../helpers/fake-run-agent"
import { FakeWorkspaceManager } from "../../../helpers/fake-workspace-manager"

const okResult: RunEvent = {
  kind: "result",
  ok: true,
  text: " fixed it ",
  sessionId: null,
  costUsd: 0.1,
  denials: [],
}

function setup(events: RunEvent[]) {
  const workspaces = new FakeWorkspaceManager()
  const runAgent = new FakeRunAgent(events)
  const activeRuns = new ActiveRuns()
  const useCase = new RequestFixUseCase(
    workspaces,
    runAgent.asUseCase(),
    activeRuns,
  )
  const run = async () => {
    const out: FixEvent[] = []
    for await (const event of useCase.execute({
      chatId: 1,
      threadId: 0,
      instruction: "fix the bug",
    })) {
      out.push(event)
    }

    return out
  }

  return { workspaces, runAgent, activeRuns, run }
}

describe("RequestFixUseCase", () => {
  it("runs the agent in fix mode inside a workspace and yields fixed", async () => {
    const { workspaces, runAgent, run } = setup([okResult])
    const events = await run()
    expect(events.map((event) => event.kind)).toEqual(["result", "fixed"])
    const fixed = events[1] as Extract<FixEvent, { kind: "fixed" }>
    expect(fixed.summary).toBe("fixed it")
    expect(runAgent.requests[0]).toMatchObject({
      mode: "fix",
      prompt: "fix the bug",
      workspaceId: fixed.workspace.id,
    })
    expect(workspaces.removed).toEqual([])
  })

  it("falls back to the instruction when the agent gave no summary", async () => {
    const { run } = setup([{ ...okResult, text: "  " } as RunEvent])
    const fixed = (await run()).at(-1) as Extract<FixEvent, { kind: "fixed" }>
    expect(fixed.summary).toBe("fix the bug")
  })

  it("is busy without cloning when the thread has an active run", async () => {
    const { workspaces, activeRuns, run } = setup([okResult])
    activeRuns.begin(1, 0)
    expect(await run()).toEqual([{ kind: "busy" }])
    expect(workspaces.files.size).toBe(0)
  })

  it("is unavailable when the clone cannot be created", async () => {
    const { workspaces, runAgent, run } = setup([okResult])
    workspaces.failCreate = true
    expect(await run()).toEqual([{ kind: "unavailable" }])
    expect(runAgent.requests).toHaveLength(0)
  })

  it.each([
    ["failed result", [{ ...okResult, ok: false } as RunEvent]],
    [
      "refused",
      [{ kind: "refused", reason: "daily_limit_reached" } as RunEvent],
    ],
    ["busy", [{ kind: "busy" } as RunEvent]],
  ])(
    "removes the clone when nothing is delivered (%s)",
    async (_name, events) => {
      const { workspaces, run } = setup(events)
      const out = await run()
      expect(out.some((event) => event.kind === "fixed")).toBe(false)
      expect(workspaces.removed).toHaveLength(1)
    },
  )
})
