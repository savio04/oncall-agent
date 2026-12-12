import { mkdtempSync, rmSync } from "node:fs"
import type { DatabaseSync } from "node:sqlite"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Session } from "@/domain/agent/enterprise/entities/session"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { CreatePairingCodeUseCase } from "@/domain/owner/application/use-cases/create-pairing-code"
import { PairOwnerUseCase } from "@/domain/owner/application/use-cases/pair-owner"
import { Proposal } from "@/domain/proposal/enterprise/entities/proposal"
import { openDatabase } from "@/infra/database/sqlite"
import { SqliteAuditRepository } from "@/infra/database/sqlite/repositories/sqlite-audit-repository"
import { SqliteOwnerRepository } from "@/infra/database/sqlite/repositories/sqlite-owner-repository"
import { SqlitePairingCodeRepository } from "@/infra/database/sqlite/repositories/sqlite-pairing-code-repository"
import { SqliteProposalRepository } from "@/infra/database/sqlite/repositories/sqlite-proposal-repository"
import { SqliteSessionRepository } from "@/infra/database/sqlite/repositories/sqlite-session-repository"
import { SqliteSpendRepository } from "@/infra/database/sqlite/repositories/sqlite-spend-repository"

let directory: string
let database: DatabaseSync
const databasePath = () => join(directory, "oncall-agent.db")

const repositories = (target: DatabaseSync) => ({
  owners: new SqliteOwnerRepository(target),
  codes: new SqlitePairingCodeRepository(target),
  sessions: new SqliteSessionRepository(target),
  proposals: new SqliteProposalRepository(target),
  audits: new SqliteAuditRepository(target),
  spends: new SqliteSpendRepository(target),
})
let repos: ReturnType<typeof repositories>

const clock = { now: () => new Date("2026-12-11T10:00:00Z") }
const pairing = () => ({
  create: new CreatePairingCodeUseCase(repos.owners, repos.codes),
  pair: new PairOwnerUseCase(repos.owners, repos.codes, clock),
})
const newCode = async () => {
  const result = await pairing().create.execute()
  if (result.kind !== "created") throw new Error("expected a created code")
  return result.code
}
const session = (
  chatId: number,
  threadId: number,
  claudeSessionId: string,
  mode: "triage" | "fix" = "triage",
) =>
  Session.create({
    chatId,
    threadId,
    claudeSessionId,
    mode,
    updatedAt: new Date(),
  })
const proposal = (id = "p1") =>
  Proposal.create(
    {
      branch: "oncall/x",
      workspaceDir: "/c",
      diffHash: "h",
      summary: "s",
      testsResult: "pass",
      status: "pending",
      prNumber: null,
      baseSha: "abc",
      createdAt: new Date("2026-12-11T10:00:00Z"),
    },
    id,
  )
const audit = (
  action: string,
  extra: { proposalId?: string; sha?: string; pr?: number } = {},
) =>
  AuditEntry.create({
    at: new Date(),
    action,
    proposalId: extra.proposalId ?? null,
    sha: extra.sha ?? null,
    pr: extra.pr ?? null,
  })

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-"))
  database = openDatabase(databasePath())
  repos = repositories(database)
})
afterEach(() => {
  database.close()
  rmSync(directory, { recursive: true, force: true })
})

describe("pairing", () => {
  it("sets the owner with a valid code and invalidates the code", async () => {
    const code = await newCode()
    expect(await repos.owners.find()).toBeNull()
    expect(await pairing().pair.execute({ code, telegramId: 111 })).toBe(true)
    expect((await repos.owners.find())?.telegramId).toBe(111)
    expect(await pairing().pair.execute({ code, telegramId: 222 })).toBe(false)
  })

  it("rejects a wrong code and sets no owner", async () => {
    await newCode()
    expect(
      await pairing().pair.execute({ code: "wrong", telegramId: 111 }),
    ).toBe(false)
    expect(await repos.owners.find()).toBeNull()
  })

  it("does not replace the paired owner, even with another valid code", async () => {
    const first = await newCode()
    const second = await newCode()
    await pairing().pair.execute({ code: first, telegramId: 111 })
    expect(
      await pairing().pair.execute({ code: second, telegramId: 222 }),
    ).toBe(false)
    expect((await repos.owners.find())?.telegramId).toBe(111)
  })

  it("stores only the sha256 hash of the code", async () => {
    const code = await newCode()
    const rows = database.prepare("SELECT hash FROM pairing_codes").all() as {
      hash: string
    }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]?.hash).not.toBe(code)
    expect(rows[0]?.hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it("consume is single-use at the repository level", async () => {
    await repos.codes.create("hash-1")
    expect(await repos.codes.consume("hash-1", new Date())).toBe(true)
    expect(await repos.codes.consume("hash-1", new Date())).toBe(false)
    expect(await repos.codes.consume("unknown", new Date())).toBe(false)
  })
})

describe("persistence across restarts", () => {
  it("keeps owner, session and proposal when the database is reopened", async () => {
    await pairing().pair.execute({ code: await newCode(), telegramId: 111 })
    await repos.sessions.save(session(1, 0, "s-1"))
    await repos.proposals.create(proposal())
    database.close()
    database = openDatabase(databasePath())
    repos = repositories(database)
    expect((await repos.owners.find())?.telegramId).toBe(111)
    expect((await repos.sessions.find(1, 0))?.claudeSessionId).toBe("s-1")
    expect((await repos.proposals.findById("p1"))?.status).toBe("pending")
  })
})

describe("sessions", () => {
  it("updates the session of the same chat and allows clearing", async () => {
    await repos.sessions.save(session(1, 0, "a"))
    await repos.sessions.save(session(1, 0, "b", "fix"))
    expect(await repos.sessions.find(1, 0)).toMatchObject({
      claudeSessionId: "b",
      mode: "fix",
      threadId: 0,
    })
    await repos.sessions.delete(1, 0)
    expect(await repos.sessions.find(1, 0)).toBeNull()
  })

  it("gives each thread of the same chat its own session", async () => {
    await repos.sessions.save(session(1, 10, "t10"))
    await repos.sessions.save(session(1, 20, "t20"))
    expect((await repos.sessions.find(1, 10))?.claudeSessionId).toBe("t10")
    expect((await repos.sessions.find(1, 20))?.claudeSessionId).toBe("t20")
    expect(await repos.sessions.find(1, 0)).toBeNull()
    await repos.sessions.delete(1, 10)
    expect(await repos.sessions.find(1, 10)).toBeNull()
    expect((await repos.sessions.find(1, 20))?.claudeSessionId).toBe("t20")
  })
})

describe("proposals", () => {
  it("only changes status from the expected one (double tap does not repeat)", async () => {
    await repos.proposals.create(proposal())
    expect(await repos.proposals.transition("p1", "pending", "approved")).toBe(
      true,
    )
    expect(await repos.proposals.transition("p1", "pending", "approved")).toBe(
      false,
    )
    expect(
      await repos.proposals.transition("p1", "approved", "pr_open", 42),
    ).toBe(true)
    expect(await repos.proposals.findById("p1")).toMatchObject({
      status: "pr_open",
      prNumber: 42,
    })
  })

  it("keeps the PR number when a later transition gives none", async () => {
    await repos.proposals.create(proposal())
    await repos.proposals.transition("p1", "pending", "pr_open", 42)
    await repos.proposals.transition("p1", "pr_open", "merged")
    expect((await repos.proposals.findById("p1"))?.prNumber).toBe(42)
  })

  it("returns null for a missing proposal", async () => {
    expect(await repos.proposals.findById("missing")).toBeNull()
  })

  it("lists by status", async () => {
    await repos.proposals.create(proposal("p1"))
    await repos.proposals.create(proposal("p2"))
    await repos.proposals.transition("p2", "pending", "rejected")
    expect(
      (await repos.proposals.listByStatus(["pending"])).map((p) => p.id),
    ).toEqual(["p1"])
    expect(await repos.proposals.listByStatus([])).toEqual([])
  })
})

describe("audit", () => {
  it("lists newest to oldest, respecting the limit", async () => {
    await repos.audits.add(audit("approved", { proposalId: "p1" }))
    await repos.audits.add(audit("pr_opened", { proposalId: "p1", pr: 7 }))
    await repos.audits.add(audit("merged", { pr: 7, sha: "abc" }))
    const list = await repos.audits.listRecent(2)
    expect(list.map((entry) => entry.action)).toEqual(["merged", "pr_opened"])
    expect(list[1]).toMatchObject({ pr: 7, proposalId: "p1" })
  })
})

describe("daily spend", () => {
  it("adds within the same day and separates different days", async () => {
    const day1 = new Date("2026-12-09T10:00:00Z")
    const day2 = new Date("2026-12-10T10:00:00Z")
    await repos.spends.add(0.1, day1)
    await repos.spends.add(0.25, day1)
    await repos.spends.add(1, day2)
    expect(await repos.spends.totalForDay(day1)).toBeCloseTo(0.35)
    expect(await repos.spends.totalForDay(day2)).toBe(1)
    expect(
      await repos.spends.totalForDay(new Date("2026-12-11T00:00:00Z")),
    ).toBe(0)
  })
})
