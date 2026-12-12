import { inject, injectable } from "tsyringe"

import { Clock } from "@/core/clock"

import { SpendRepository } from "../repositories/spend-repository"

export interface RecordSpendUseCaseRequest {
  costUsd: number
}

/** Adds the cost reported by claude to today's spend (also on failed or cancelled calls). */
@injectable()
export class RecordSpendUseCase {
  constructor(
    @inject("SpendRepository")
    private readonly spendRepository: SpendRepository,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async execute({ costUsd }: RecordSpendUseCaseRequest) {
    if (costUsd > 0) {
      await this.spendRepository.add(costUsd, this.clock.now())
    }
  }
}
