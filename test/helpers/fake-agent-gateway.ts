import {
  AgentEvent,
  AgentGateway,
  AgentRunRequest,
  AgentRunStart,
} from "@/domain/agent/application/gateways/agent-gateway"

/** Scripted gateway: each `start` replays the next script (or the last one). */
export type FakeScript =
  | { status: "busy" }
  | { status: "unavailable" }
  | { status: "started"; runId?: string | null; events: AgentEvent[] }

export class FakeAgentGateway implements AgentGateway {
  requests: AgentRunRequest[] = []
  cancelled: string[] = []
  cancelResult = true
  private scripts: FakeScript[]

  constructor(...scripts: FakeScript[]) {
    this.scripts = scripts
  }

  async start(request: AgentRunRequest): Promise<AgentRunStart> {
    this.requests.push(request)
    const script =
      (this.scripts.length > 1 ? this.scripts.shift() : this.scripts[0]) ??
      ({ status: "unavailable" } as const)

    if (script.status !== "started") {
      return { status: script.status }
    }

    const events = script.events

    return {
      status: "started",
      runId: script.runId ?? null,
      events: (async function* () {
        yield* events
      })(),
    }
  }

  async cancel(runId: string) {
    this.cancelled.push(runId)

    return this.cancelResult
  }
}

export const initEvent = (sessionId = "s1"): AgentEvent => ({
  kind: "init",
  sessionId,
})

export const resultEvent = (
  overrides: Partial<Extract<AgentEvent, { kind: "result" }>> = {},
): AgentEvent => ({
  kind: "result",
  ok: true,
  text: "ok",
  sessionId: "s1",
  costUsd: 0.001,
  denials: [],
  ...overrides,
})
