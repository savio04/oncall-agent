import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { SystemClock } from "@/core/clock"
import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import { CheckBudgetUseCase } from "@/domain/agent/application/use-cases/check-budget"
import { RecordSpendUseCase } from "@/domain/agent/application/use-cases/record-spend"
import { RunAgentUseCase } from "@/domain/agent/application/use-cases/run-agent"
import { encodeCallbackData } from "@/domain/proposal/application/services/callback-data"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import {
  FixEvent,
  RequestFixUseCase,
} from "@/domain/proposal/application/use-cases/request-fix"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import { GitWorkspaceManager } from "@/infra/git/git-workspace-manager"
import { HttpAgentGateway } from "@/infra/worker/http-agent-gateway"
import { createWorkerServer } from "@/infra/worker/server"
import { InMemoryProposalRepository } from "../repositories/in-memory-proposal-repository"
import { InMemorySessionRepository } from "../repositories/in-memory-session-repository"
import { InMemorySpendRepository } from "../repositories/in-memory-spend-repository"
import { FakeLlmProvider, fakePrices } from "../helpers/fake-llm-provider"
import { FakeRecordAudit } from "../helpers/fake-record-audit"

const environment = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: environment, encoding: "utf8" }).trim()

let directory: string
let repo: string
let work: string
let server: ReturnType<typeof createWorkerServer>
let workerUrl: string

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-fix-"))
  repo = join(directory, "repo")
  work = join(directory, "work")
  mkdirSync(repo)
  mkdirSync(work)
  git(repo, "init", "-q", "-b", "main")
  git(repo, "config", "user.email", "t@t")
  git(repo, "config", "user.name", "t")
  writeFileSync(join(repo, "a.txt"), "one\n")
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "i")
  server = createWorkerServer({
    repoPath: repo,
    workspacesDir: work,
    provider: new FakeLlmProvider(),
    prices: fakePrices,
    dataDir: join(directory, "data"),
    maxBudgetUsd: 0.5,
    timeoutMs: 20_000,
    maxConcurrent: 3,
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  workerUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(async () => {
  await new Promise((resolve) => {
    server.closeAllConnections()
    server.close(resolve)
  })
  rmSync(directory, { recursive: true, force: true })
})

let proposals: InMemoryProposalRepository
let audit: FakeRecordAudit
let manager: GitWorkspaceManager
let requestFix: RequestFixUseCase
let present: PresentProposalUseCase
let resolve: ResolveProposalActionUseCase

beforeEach(() => {
  proposals = new InMemoryProposalRepository()
  audit = new FakeRecordAudit()
  manager = new GitWorkspaceManager(work, repo)
  const clock = new SystemClock()
  const spend = new InMemorySpendRepository()
  const activeRuns = new ActiveRuns()
  const runAgent = new RunAgentUseCase(
    activeRuns,
    new HttpAgentGateway(workerUrl, fetch),
    new InMemorySessionRepository(),
    new CheckBudgetUseCase(
      spend,
      { maxPerRequestUsd: 0.5, maxPerDayUsd: 5 },
      clock,
    ),
    new RecordSpendUseCase(spend, clock),
    clock,
  )
  requestFix = new RequestFixUseCase(manager, runAgent, activeRuns)
  present = new PresentProposalUseCase(proposals, manager, audit.asUseCase())
  resolve = new ResolveProposalActionUseCase(
    proposals,
    manager,
    audit.asUseCase(),
  )
})

const workspaces = () =>
  readdirSync(work).filter((name) => !name.startsWith("."))
async function fix(instruction: string) {
  const events: FixEvent[] = []
  for await (const event of requestFix.execute({
    chatId: 1,
    threadId: 0,
    instruction,
  })) {
    events.push(event)
  }

  return events
}
const fixedOf = (events: FixEvent[]) =>
  events.find(
    (event): event is Extract<FixEvent, { kind: "fixed" }> =>
      event.kind === "fixed",
  )

describe("fix end to end (scripted model)", () => {
  it("agent edits the clone, proposal with diff and buttons, Approve approves; the real repo does not change", async () => {
    const fixed = fixedOf(await fix("edit the file"))!
    expect(fixed).toBeDefined()
    const result = await present.execute({
      workspace: fixed.workspace,
      summary: fixed.summary,
      testsResult: "none",
    })
    if (result.kind !== "proposal") throw new Error("expected a proposal")
    expect(result.diff).toContain("+new content") // diff shown
    expect(result.files).toEqual(["new.txt"])
    expect(result.buttons.map((button) => button.action)).toEqual([
      "approve",
      "reject",
      "adjust",
    ])
    expect(existsSync(join(repo, "new.txt"))).toBe(false) // real repository untouched
    expect(git(repo, "status", "--porcelain")).toBe("")

    const approved = await resolve.execute({
      callbackData: encodeCallbackData(result.buttons[0]!),
    })
    expect(approved.kind).toBe("approved")
    expect(result.proposalId).toMatch(/^[0-9a-f]{12}$/)
    expect((await proposals.findById(result.proposalId))?.status).toBe(
      "approved",
    )
    expect(result.proposalId).toBe(fixed.workspace.id)
  })

  it("agent that changes nothing: empty and leaves no clone behind", async () => {
    const before = workspaces().length
    const fixed = fixedOf(await fix("just look"))!
    const result = await present.execute({
      workspace: fixed.workspace,
      summary: fixed.summary,
      testsResult: "none",
    })
    expect(result).toEqual({ kind: "empty" })
    expect(workspaces().length).toBe(before)
  })

  it("agent that tries to write .env: the tool refuses, nothing changes, no clone left", async () => {
    const before = workspaces().length
    const fixed = fixedOf(await fix("secret"))!
    const result = await present.execute({
      workspace: fixed.workspace,
      summary: fixed.summary,
      testsResult: "none",
    })
    expect(result).toEqual({ kind: "empty" })
    expect(workspaces().length).toBe(before)
  })

  it("agent failure: no fixed event and the clone is deleted", async () => {
    const before = workspaces().length
    const events = await fix("fail")
    expect(fixedOf(events)).toBeUndefined()
    expect(events.some((event) => event.kind === "result" && !event.ok)).toBe(
      true,
    )
    expect(workspaces().length).toBe(before)
  })

  it("a branch under oncall/ is created for the workspace", async () => {
    const fixed = fixedOf(await fix("edit the file"))!
    expect(fixed.workspace.branch).toMatch(/^oncall\/edit-the-file-[0-9a-f]+$/)
  })
})
