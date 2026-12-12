import { beforeEach, describe, expect, it } from "vitest"
import {
  Proposal,
  ProposalStatus,
} from "@/domain/proposal/enterprise/entities/proposal"
import { CleanupWorkspacesUseCase } from "@/domain/proposal/application/use-cases/cleanup-workspaces"
import { InMemoryProposalRepository } from "../../../repositories/in-memory-proposal-repository"
import { FakeWorkspaceManager } from "../../../helpers/fake-workspace-manager"

let workspaces: FakeWorkspaceManager
let proposals: InMemoryProposalRepository
let useCase: CleanupWorkspacesUseCase

const statuses: ProposalStatus[] = [
  "pending",
  "approved",
  "pr_open",
  "rejected",
  "expired",
  "merged",
]

beforeEach(() => {
  workspaces = new FakeWorkspaceManager()
  proposals = new InMemoryProposalRepository()
  useCase = new CleanupWorkspacesUseCase(proposals, workspaces)
})

async function addProposal(status: ProposalStatus) {
  const workspace = await workspaces.create(status)
  await proposals.create(
    Proposal.create(
      {
        branch: workspace.branch,
        workspaceDir: workspace.directory,
        diffHash: "h",
        summary: "s",
        testsResult: "none",
        status,
        prNumber: null,
        baseSha: workspace.baseSha,
        createdAt: new Date(),
      },
      workspace.id,
    ),
  )

  return workspace.directory
}

describe("CleanupWorkspacesUseCase", () => {
  it("deletes clones of rejected/expired/merged proposals and keeps the others", async () => {
    const directories = new Map<ProposalStatus, string>()
    for (const status of statuses)
      directories.set(status, await addProposal(status))
    expect(await useCase.execute()).toBe(3)
    for (const status of statuses) {
      expect(workspaces.exists(directories.get(status)!), status).toBe(
        ["pending", "approved", "pr_open"].includes(status),
      )
    }
    expect(await useCase.execute()).toBe(0) // idempotent
  })

  it("does not count a clone the manager refuses to remove", async () => {
    await addProposal("rejected")
    workspaces.refuseRemove = true
    expect(await useCase.execute()).toBe(0)
  })
})
