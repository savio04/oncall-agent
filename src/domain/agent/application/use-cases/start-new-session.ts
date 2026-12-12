import { inject, injectable } from "tsyringe"

import { SessionRepository } from "../repositories/session-repository"

export interface StartNewSessionUseCaseRequest {
  chatId: number
  threadId: number
}

/** /new: forgets the session of this thread. */
@injectable()
export class StartNewSessionUseCase {
  constructor(
    @inject("SessionRepository")
    private readonly sessionRepository: SessionRepository,
  ) {}

  async execute({ chatId, threadId }: StartNewSessionUseCaseRequest) {
    await this.sessionRepository.delete(chatId, threadId)
  }
}
