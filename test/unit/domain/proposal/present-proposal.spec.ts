import { beforeEach, describe, expect, it } from "vitest"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { Workspace } from "@/domain/proposal/application/gateways/workspace-manager"
import { InMemoryProposalRepository } from "../../../repositories/in-memory-proposal-repository"
import { FakeRecordAudit } from "../../../helpers/fake-record-audit"
import { FakeWorkspaceManager } from "../../../helpers/fake-workspace-manager"

let workspaces: FakeWorkspaceManager
let proposals: InMemoryProposalRepository
let audit: FakeRecordAudit
let workspace: Workspace
let useCase: PresentProposalUseCase

beforeEach(async () => {
  workspaces = new FakeWorkspaceManager()
  proposals = new InMemoryProposalRepository()
  audit = new FakeRecordAudit()
  workspace = await workspaces.create("bug")
  useCase = new PresentProposalUseCase(proposals, workspaces, audit.asUseCase())
})

const present = (testsResult: "pass" | "fail" | "none" = "pass") =>
  useCase.execute({ workspace, summary: "Fix the bug", testsResult })

describe("PresentProposalUseCase", () => {
  it("stores a pending proposal and returns files, diff and 3 buttons as data", async () => {
    workspaces.edit(workspace.directory, "a.txt", "changed")
    const result = await present()
    if (result.kind !== "proposal") throw new Error("expected proposal")
    expect(result.files).toEqual(["a.txt"])
    expect(result.diff).toContain("+changed")
    expect(result.buttons.map((button) => button.action)).toEqual([
      "approve",
      "reject",
      "adjust",
    ])
    expect(result.buttons.every((b) => b.proposalId === workspace.id)).toBe(
      true,
    )
    expect((await proposals.findById(workspace.id))?.status).toBe("pending")
    expect(audit.entries).toEqual([
      {
        action: "proposal_created",
        proposalId: workspace.id,
        sha: workspace.baseSha,
      },
    ])
  })

  it("no change: no proposal", async () => {
    expect(await present()).toEqual({ kind: "empty" })
    expect(await proposals.findById(workspace.id)).toBeNull()
    expect(workspaces.removed).toEqual([workspace.directory])
  })

  it("blocked file: refuses and creates no proposal", async () => {
    workspaces.edit(workspace.directory, ".env", "TOKEN=1")
    const result = await present()
    expect(result).toEqual({
      kind: "blocked",
      blocked: [{ file: ".env", reason: "env_secrets" }],
    })
    expect(await proposals.findById(workspace.id)).toBeNull()
    expect(audit.entries).toEqual([])
    expect(workspaces.removed).toEqual([workspace.directory])
  })

  it("diff over the limit: too_large", async () => {
    workspaces.edit(workspace.directory, "a.txt", "x".repeat(500))
    const result = await useCase.execute({
      workspace,
      summary: "s",
      testsResult: "none",
      maxDiffChars: 100,
    })
    expect(result).toEqual({ kind: "too_large", fileCount: 1 })
    expect(workspaces.removed).toEqual([workspace.directory])
  })

  it("flags sensitive-but-approvable files and new symlinks", async () => {
    workspaces.edit(workspace.directory, "package.json", "{}")
    workspaces.edit(workspace.directory, "link", "x")
    // a symlink appears in the diff as mode 120000
    const original = workspaces.getDiff.bind(workspaces)
    workspaces.getDiff = async (directory, baseSha) => {
      const value = await original(directory, baseSha)

      return {
        ...value,
        diff: `${value.diff}diff --git a/link b/link\nnew file mode 120000\nindex 0000000..abc 120000\n`,
      }
    }
    const result = await present()
    if (result.kind !== "proposal") throw new Error("expected proposal")
    expect(workspaces.removed).toEqual([])
    expect(result.flagged).toEqual([
      { file: "link", reason: "symlink" },
      { file: "package.json", reason: "package_manifest" },
    ])
  })
})
