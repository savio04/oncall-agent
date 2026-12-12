import { AgentMode } from "@/core/constants"

export interface AgentRunRequest {
  mode: AgentMode
  prompt: string
  maxBudgetUsd: number
  /** Stored session to resume (triage only). */
  resumeSessionId?: string
  /** Fix mode: id of the workspace (clone) the agent may edit. */
  workspaceId?: string
}

export type AgentEvent =
  | { kind: "init"; sessionId: string }
  | { kind: "text"; text: string }
  | { kind: "tool"; name: string }
  | {
      kind: "result"
      ok: boolean
      text: string
      sessionId: string | null
      costUsd: number
      denials: string[]
      error?: string
    }

export type AgentRunStart =
  | {
      status: "started"
      /** Worker-side id used by `cancel`; null if the worker did not give one. */
      runId: string | null
      events: AsyncIterable<AgentEvent>
    }
  | { status: "busy" }
  | { status: "unavailable" }

/** Port to the isolated worker that runs the agent loop. */
export abstract class AgentGateway {
  abstract start(
    request: AgentRunRequest,
    signal: AbortSignal,
  ): Promise<AgentRunStart>
  abstract cancel(runId: string): Promise<boolean>
}
