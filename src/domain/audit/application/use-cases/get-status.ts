import { inject, injectable } from "tsyringe"
import { Clock } from "@/core/clock"
import { SessionRepository } from "@/domain/agent/application/repositories/session-repository"
import { SpendRepository } from "@/domain/agent/application/repositories/spend-repository"
import { deployOutcomeActions } from "../audit-actions"
import { AuditRepository } from "../repositories/audit-repository"

export interface BudgetLimits {
  maxPerRequestUsd: number
  maxPerDayUsd: number
}

@injectable()
export class GetStatusUseCase {
  constructor(
    @inject("SessionRepository")
    private readonly sessionRepository: SessionRepository,
    @inject("SpendRepository")
    private readonly spendRepository: SpendRepository,
    @inject("AuditRepository")
    private readonly auditRepository: AuditRepository,
    @inject("BudgetLimits") private readonly limits: BudgetLimits,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async execute(input: { chatId: number; threadId: number }) {
    const [session, spentToday, recent] = await Promise.all([
      this.sessionRepository.find(input.chatId, input.threadId),
      this.spendRepository.totalForDay(this.clock.now()),
      this.auditRepository.listRecent(200),
    ])

    return {
      session,
      spentToday,
      maxPerDayUsd: this.limits.maxPerDayUsd,
      lastDeployEntry:
        recent.find((entry) => deployOutcomeActions.includes(entry.action)) ??
        null,
    }
  }
}
