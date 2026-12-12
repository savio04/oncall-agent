import { beforeEach, describe, expect, it } from "vitest"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { PublishApprovedProposalUseCase } from "@/domain/proposal/application/use-cases/publish-approved-proposal"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import { encodeCallbackData } from "@/domain/proposal/application/services/callback-data"
import { InMemoryProposalRepository } from "../../../repositories/in-memory-proposal-repository"
import { FakePullRequestGateway } from "../../../helpers/fake-pull-request-gateway"
import { FakeRecordAudit } from "../../../helpers/fake-record-audit"
import { FakeWorkspaceManager } from "../../../helpers/fake-workspace-manager"

let workspaces: FakeWorkspaceManager
let proposals: InMemoryProposalRepository
let pullRequests: FakePullRequestGateway
let audit: FakeRecordAudit
let publish: PublishApprovedProposalUseCase
let proposalId: string

beforeEach(async () => {
  workspaces = new FakeWorkspaceManager()
  proposals = new InMemoryProposalRepository()
  pullRequests = new FakePullRequestGateway()
  audit = new FakeRecordAudit()
  publish = new PublishApprovedProposalUseCase(
    proposals,
    workspaces,
    pullRequests,
    audit.asUseCase(),
  )
  const workspace = await workspaces.create("bug")
  proposalId = workspace.id
  workspaces.edit(workspace.directory, "a.txt", "changed")
  const present = await new PresentProposalUseCase(
    proposals,
    workspaces,
    audit.asUseCase(),
  ).execute({
    workspace,
    summary: "Fix the bug\n\ndetails",
    testsResult: "pass",
  })
  if (present.kind !== "proposal") throw new Error("expected proposal")
  const resolved = await new ResolveProposalActionUseCase(
    proposals,
    workspaces,
    audit.asUseCase(),
  ).execute({ callbackData: encodeCallbackData(present.buttons[0]!) })
  if (resolved.kind !== "approved") throw new Error("expected approved")
})

describe("PublishApprovedProposalUseCase", () => {
  it("same base: commits, pushes, opens the PR and the proposal becomes pr_open", async () => {
    const result = await publish.execute({ proposalId })
    expect(result).toEqual({
      kind: "pr",
      number: 9,
      url: "https://github.com/owner/name/pull/9",
      alreadyExisted: false,
    })
    const proposal = (await proposals.findById(proposalId))!
    expect(proposal.status).toBe("pr_open")
    expect(proposal.prNumber).toBe(9)
    expect(pullRequests.pushed).toEqual([proposal.branch])
    expect(pullRequests.opened[0]).toMatchObject({
      head: proposal.branch,
      title: "Fix the bug",
    })
    expect(workspaces.commits).toHaveLength(1)
    expect(audit.actions).toEqual(
      expect.arrayContaining(["pushed", "pr_opened"]),
    )
  })

  it("base moved: expires, no push and no PR", async () => {
    pullRequests.baseSha = "f".repeat(40)
    expect(await publish.execute({ proposalId })).toEqual({
      kind: "base_moved",
      currentSha: "f".repeat(40),
    })
    expect((await proposals.findById(proposalId))?.status).toBe("expired")
    expect(pullRequests.pushed).toEqual([])
    expect(workspaces.commits).toEqual([])
    expect(audit.actions).toContain("base_moved")
  })

  it("PR failure: back to pending with the error code, and the retry reuses the commit", async () => {
    pullRequests.failOpen = true
    const failed = await publish.execute({ proposalId })
    expect(failed).toMatchObject({
      kind: "failed",
      reason: "error",
      error: { code: "GITHUB_REQUEST_FAILED" },
    })
    expect((await proposals.findById(proposalId))?.status).toBe("pending")
    expect(audit.actions).toContain("publish_failed")

    pullRequests.failOpen = false
    expect(await proposals.transition(proposalId, "pending", "approved")).toBe(
      true,
    )
    expect((await publish.execute({ proposalId })).kind).toBe("pr")
    expect(workspaces.commits).toHaveLength(1) // no second commit
  })

  it("a proposal that is not approved: does nothing", async () => {
    await proposals.transition(proposalId, "approved", "pending")
    expect(await publish.execute({ proposalId })).toEqual({
      kind: "failed",
      reason: "not_approved",
    })
    expect(pullRequests.pushed).toEqual([])
    expect(await publish.execute({ proposalId: "unknown" })).toMatchObject({
      reason: "not_approved",
    })
  })
})
