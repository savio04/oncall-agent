import { beforeEach, describe, expect, it } from "vitest"

import { InMemorySpendRepository } from "../../../repositories/in-memory-spend-repository"

import { CheckBudgetUseCase } from "@/domain/agent/application/use-cases/check-budget"
import { RecordSpendUseCase } from "@/domain/agent/application/use-cases/record-spend"

const limits = { maxPerRequestUsd: 0.5, maxPerDayUsd: 5 }
const day = new Date("2026-12-09T12:00:00Z")

let spendRepository: InMemorySpendRepository
let now = day
const clock = { now: () => now }
let checkBudget: CheckBudgetUseCase
let recordSpend: RecordSpendUseCase

beforeEach(() => {
  now = day
  spendRepository = new InMemorySpendRepository()
  checkBudget = new CheckBudgetUseCase(spendRepository, limits, clock)
  recordSpend = new RecordSpendUseCase(spendRepository, clock)
})

describe("CheckBudgetUseCase", () => {
  it("allows with the per-request cap when the day has room", async () => {
    expect(await checkBudget.execute()).toEqual({
      ok: true,
      spentToday: 0,
      maxBudgetUsd: 0.5,
    })
  })

  it("lowers the call cap to what is left of the day", async () => {
    await recordSpend.execute({ costUsd: 4.8 })
    const result = await checkBudget.execute()

    expect(result.ok).toBe(true)

    if (result.ok) {
      expect(result.maxBudgetUsd).toBeCloseTo(0.2)
    }
  })

  it("refuses when the daily limit is reached, with the refusal data", async () => {
    await recordSpend.execute({ costUsd: 5 })

    expect(await checkBudget.execute()).toEqual({
      ok: false,
      spentToday: 5,
      reason: "DAILY_LIMIT_REACHED",
      limitUsd: 5,
    })
  })

  it("refuses when what is left is below the useful minimum", async () => {
    await recordSpend.execute({ costUsd: 4.995 })

    expect((await checkBudget.execute()).ok).toBe(false)
  })

  it("refuses even when spend exceeded the cap (claude's cap is approximate)", async () => {
    await recordSpend.execute({ costUsd: 5.3 })

    expect((await checkBudget.execute()).ok).toBe(false)
  })

  it("does not count yesterday's spend today", async () => {
    now = new Date("2026-12-08T12:00:00Z")
    await recordSpend.execute({ costUsd: 5 })
    now = day

    expect((await checkBudget.execute()).ok).toBe(true)
  })
})

describe("RecordSpendUseCase", () => {
  it("adds costs and ignores zero or negative", async () => {
    await recordSpend.execute({ costUsd: 0.1 })
    await recordSpend.execute({ costUsd: 0.25 })
    await recordSpend.execute({ costUsd: 0 })
    await recordSpend.execute({ costUsd: -1 })

    expect(await spendRepository.totalForDay(day)).toBeCloseTo(0.35)
  })
})
