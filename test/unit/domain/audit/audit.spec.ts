import { beforeEach, describe, expect, it } from "vitest"
import { Clock } from "@/core/clock"
import { Session } from "@/domain/agent/enterprise/entities/session"
import { auditActions } from "@/domain/audit/application/audit-actions"
import { GetStatusUseCase } from "@/domain/audit/application/use-cases/get-status"
import { ListHistoryUseCase } from "@/domain/audit/application/use-cases/list-history"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { Owner } from "@/domain/owner/enterprise/entities/owner"
import { InMemoryAuditRepository } from "../../../repositories/in-memory-audit-repository"
import { InMemoryOwnerRepository } from "../../../repositories/in-memory-owner-repository"
import { InMemorySessionRepository } from "../../../repositories/in-memory-session-repository"
import { InMemorySpendRepository } from "../../../repositories/in-memory-spend-repository"

const now = new Date("2026-12-11T10:00:00Z")
const clock: Clock = { now: () => now }

let audits: InMemoryAuditRepository
let owners: InMemoryOwnerRepository
let sessions: InMemorySessionRepository
let spends: InMemorySpendRepository
let record: RecordAuditUseCase

beforeEach(() => {
  audits = new InMemoryAuditRepository()
  owners = new InMemoryOwnerRepository()
  sessions = new InMemorySessionRepository()
  spends = new InMemorySpendRepository()
  record = new RecordAuditUseCase(audits, clock)
})

describe("RecordAudit", () => {
  it("stores the entry with the clock time and null optional fields", async () => {
    await record.execute({ action: auditActions.merged, pr: 7, sha: "abc" })
    expect(audits.items[0]).toMatchObject({
      at: now,
      action: "merged",
      pr: 7,
      sha: "abc",
      proposalId: null,
    })
  })
})

describe("ListHistory", () => {
  it("lists newest first, respecting the limit, with the owner id", async () => {
    await owners.create(Owner.create({ telegramId: 111, pairedAt: now }))
    await record.execute({ action: "a" })
    await record.execute({ action: "b" })
    await record.execute({ action: "c" })
    const result = await new ListHistoryUseCase(audits, owners).execute({
      limit: 2,
    })
    expect(result.entries.map((entry) => entry.action)).toEqual(["c", "b"])
    expect(result.ownerTelegramId).toBe(111)
  })

  it("returns a null owner when not paired and clamps the limit to 1..50", async () => {
    for (let index = 0; index < 60; index++) {
      await record.execute({ action: `a${index}` })
    }
    const useCase = new ListHistoryUseCase(audits, owners)
    expect((await useCase.execute({ limit: 500 })).entries).toHaveLength(50)
    const low = await useCase.execute({ limit: 0 })
    expect(low.entries).toHaveLength(1)
    expect(low.ownerTelegramId).toBeNull()
  })
})

describe("GetStatus", () => {
  const build = () =>
    new GetStatusUseCase(
      sessions,
      spends,
      audits,
      { maxPerRequestUsd: 0.5, maxPerDayUsd: 5 },
      clock,
    )

  it("returns no session, zero spend and no deploy when empty", async () => {
    expect(await build().execute({ chatId: 1, threadId: 0 })).toEqual({
      session: null,
      spentToday: 0,
      maxPerDayUsd: 5,
      lastDeployEntry: null,
    })
  })

  it("returns the thread session, today's spend and the last deploy/rollback entry", async () => {
    await sessions.save(
      Session.create({
        chatId: 1,
        threadId: 10,
        claudeSessionId: "s",
        mode: "triage",
        updatedAt: now,
      }),
    )
    await spends.add(1.25, now)
    await record.execute({
      action: auditActions.deploySuccess,
      proposalId: "p1",
    })
    await record.execute({ action: auditActions.merged })
    const status = await build().execute({ chatId: 1, threadId: 10 })
    expect(status.session?.claudeSessionId).toBe("s")
    expect(status.spentToday).toBe(1.25)
    expect(status.lastDeployEntry?.action).toBe("deploy_success")
    expect(await build().execute({ chatId: 1, threadId: 0 })).toMatchObject({
      session: null,
    })
  })

  it("counts a timed-out deploy as the last deploy", async () => {
    await record.execute({ action: auditActions.deployTimedOut })
    expect(
      (await build().execute({ chatId: 1, threadId: 0 })).lastDeployEntry
        ?.action,
    ).toBe("deploy_timed_out")
  })
})
