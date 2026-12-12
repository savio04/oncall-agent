import { injectable } from "tsyringe"

import { RunAgentUseCase, RunEvent } from "./run-agent"

export interface AskTriageUseCaseRequest {
  chatId: number
  threadId: number
  prompt: string
}

/** Read-only triage question; resumes the thread's session, if any. */
@injectable()
export class AskTriageUseCase {
  constructor(private readonly runAgent: RunAgentUseCase) {}

  execute({
    chatId,
    threadId,
    prompt,
  }: AskTriageUseCaseRequest): AsyncGenerator<RunEvent> {
    return this.runAgent.execute({ chatId, threadId, mode: "triage", prompt })
  }
}
