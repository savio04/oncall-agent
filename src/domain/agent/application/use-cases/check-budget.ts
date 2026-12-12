import { inject, injectable } from "tsyringe"

import { Clock } from "@/core/clock"

import { budgetRefusalReasons } from "../agent-error-codes"
import { SpendRepository } from "../repositories/spend-repository"

export interface BudgetLimits {
  maxPerRequestUsd: number
  maxPerDayUsd: number
}

/**
 * Refusal data for the presenter (which renders the pt-BR text):
 * `reason` is a stable code, `limitUsd` is the daily limit.
 */
export type CheckBudgetResult =
  | {
      ok: true
      spentToday: number
      /** Cap to pass to claude for this call. */
      maxBudgetUsd: number
    }
  | {
      ok: false
      spentToday: number
      reason: typeof budgetRefusalReasons.dailyLimitReached
      limitUsd: number
    }

// Below this a call is not worth starting: claude's cap is checked per step and
// is usually overshot.
const minimumUsd = 0.01

/**
 * Decides whether a new call may start. The call cap is the smaller of the
 * per-request limit and what is left of the day. Claude's cap is approximate,
 * so real spend may slightly exceed the daily one.
 */
@injectable()
export class CheckBudgetUseCase {
  constructor(
    @inject("SpendRepository")
    private readonly spendRepository: SpendRepository,
    @inject("BudgetLimits") private readonly limits: BudgetLimits,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async execute(): Promise<CheckBudgetResult> {
    const spentToday = await this.spendRepository.totalForDay(this.clock.now())
    const remaining = this.limits.maxPerDayUsd - spentToday

    if (remaining < minimumUsd) {
      return {
        ok: false,
        spentToday,
        reason: budgetRefusalReasons.dailyLimitReached,
        limitUsd: this.limits.maxPerDayUsd,
      }
    }

    return {
      ok: true,
      spentToday,
      maxBudgetUsd: Math.min(this.limits.maxPerRequestUsd, remaining),
    }
  }
}
