import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import {
  RunAgentUseCase,
  RunAgentUseCaseRequest,
  RunEvent,
} from "@/domain/agent/application/use-cases/run-agent"

/** Replays scripted events; records the requests it received. */
export class FakeRunAgent {
  requests: RunAgentUseCaseRequest[] = []

  constructor(private readonly events: RunEvent[]) {}

  async *execute(request: RunAgentUseCaseRequest): AsyncGenerator<RunEvent> {
    this.requests.push(request)
    yield* this.events
  }

  asUseCase() {
    return this as unknown as RunAgentUseCase
  }
}

export const idleActiveRuns = () => new ActiveRuns()
