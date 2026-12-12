import { inject, injectable } from "tsyringe"

import { AgentGateway } from "../gateways/agent-gateway"
import { ActiveRuns } from "../services/active-runs"

export interface CancelRunUseCaseRequest {
  chatId: number
  threadId: number
}

/** /cancel: interrupts the run in progress in this thread. */
@injectable()
export class CancelRunUseCase {
  constructor(
    @inject("ActiveRuns") private readonly activeRuns: ActiveRuns,
    @inject("AgentGateway") private readonly agentGateway: AgentGateway,
  ) {}

  async execute({ chatId, threadId }: CancelRunUseCaseRequest) {
    const run = this.activeRuns.get(chatId, threadId)

    if (!run) {
      return false
    }

    if (run.runId && (await this.agentGateway.cancel(run.runId))) {
      return true
    }

    // Falls back to the local abort: the worker kills claude when the connection drops.
    run.abort.abort()

    return true
  }
}
