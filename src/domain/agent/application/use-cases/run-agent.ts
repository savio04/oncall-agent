import { inject, injectable } from "tsyringe"

import { AgentMode } from "@/core/constants"
import { Clock } from "@/core/clock"

import { AgentEvent, AgentGateway } from "../gateways/agent-gateway"
import { SessionRepository } from "../repositories/session-repository"
import { Session } from "../../enterprise/entities/session"
import { ActiveRuns } from "../services/active-runs"
import { CheckBudgetResult, CheckBudgetUseCase } from "./check-budget"
import { RecordSpendUseCase } from "./record-spend"

/**
 * `refused` carries the budget refusal data (`reason` code, `spentToday`,
 * `limitUsd`) so the presenter can render the text.
 */
export type RunEvent =
  | AgentEvent
  | {
      kind: "refused"
      reason: string
      spentToday?: number
      limitUsd?: number
    }
  | { kind: "busy" }
  | { kind: "unavailable" }

export interface RunAgentUseCaseRequest {
  chatId: number
  threadId: number
  mode: AgentMode
  prompt: string
  /** Fix mode: id of the workspace (clone) the agent works in. */
  workspaceId?: string
}

/**
 * Runs the agent for one (chat, thread): one run at a time per thread, spend
 * recorded on every result, budget refusal before touching the worker. Only
 * triage resumes (and saves) the thread's Claude session; fix always starts
 * from scratch.
 */
@injectable()
export class RunAgentUseCase {
  constructor(
    @inject("ActiveRuns") private readonly activeRuns: ActiveRuns,
    @inject("AgentGateway") private readonly agentGateway: AgentGateway,
    @inject("SessionRepository")
    private readonly sessionRepository: SessionRepository,
    private readonly checkBudget: CheckBudgetUseCase,
    private readonly recordSpend: RecordSpendUseCase,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async *execute({
    chatId,
    threadId,
    mode,
    prompt,
    workspaceId,
  }: RunAgentUseCaseRequest): AsyncGenerator<RunEvent> {
    if (this.activeRuns.isActive(chatId, threadId)) {
      yield { kind: "busy" }
      return
    }

    const budget: CheckBudgetResult = await this.checkBudget.execute()

    if (!budget.ok) {
      yield {
        kind: "refused",
        reason: budget.reason,
        spentToday: budget.spentToday,
        limitUsd: budget.limitUsd,
      }
      return
    }

    const run = this.activeRuns.begin(chatId, threadId)

    if (!run) {
      yield { kind: "busy" }
      return
    }

    try {
      const resumeSessionId =
        mode === "triage"
          ? (await this.sessionRepository.find(chatId, threadId))
              ?.claudeSessionId
          : undefined

      const start = await this.agentGateway.start(
        {
          mode,
          prompt,
          maxBudgetUsd: budget.maxBudgetUsd,
          ...(workspaceId ? { workspaceId } : {}),
          ...(resumeSessionId ? { resumeSessionId } : {}),
        },
        run.abort.signal,
      )

      if (start.status !== "started") {
        yield { kind: start.status }
        return
      }

      run.runId = start.runId

      for await (const event of start.events) {
        if (event.kind === "init" && mode === "triage") {
          await this.sessionRepository.save(
            Session.create({
              chatId,
              threadId,
              claudeSessionId: event.sessionId,
              mode: "triage",
              updatedAt: this.clock.now(),
            }),
          )
        }

        if (event.kind === "result") {
          // Also when the run fails or is cancelled.
          await this.recordSpend.execute({ costUsd: event.costUsd })
        }

        yield event
      }
    } finally {
      this.activeRuns.end(chatId, threadId)
    }
  }
}
