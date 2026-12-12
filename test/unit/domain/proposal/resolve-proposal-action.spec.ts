import { beforeEach, describe, expect, it } from "vitest"
import { Workspace } from "@/domain/proposal/application/gateways/workspace-manager"
import {
  encodeCallbackData,
  ProposalButton,
} from "@/domain/proposal/application/services/callback-data"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import { InMemoryProposalRepository } from "../../../repositories/in-memory-proposal-repository"
import { FakeRecordAudit } from "../../../helpers/fake-record-audit"
import { FakeWorkspaceManager } from "../../../helpers/fake-workspace-manager"

let workspaces: FakeWorkspaceManager
let proposals: InMemoryProposalRepository
let audit: FakeRecordAudit
let workspace: Workspace
let resolve: ResolveProposalActionUseCase

beforeEach(async () => {
  workspaces = new FakeWorkspaceManager()
  proposals = new InMemoryProposalRepository()
  audit = new FakeRecordAudit()
  workspace = await workspaces.create("bug")
  resolve = new ResolveProposalActionUseCase(
    proposals,
    workspaces,
    audit.asUseCase(),
  )
})

async function approvable(testsResult: "pass" | "fail" | "none" = "pass") {
  workspaces.edit(workspace.directory, "a.txt", "changed")
  const present = new PresentProposalUseCase(
    proposals,
    workspaces,
    audit.asUseCase(),
  )
  const result = await present.execute({
    workspace,
    summary: "Fix",
    testsResult,
  })
  if (result.kind !== "proposal") throw new Error("expected proposal")

  return result.buttons
}
const tap = (button: ProposalButton) =>
  resolve.execute({ callbackData: encodeCallbackData(button) })
const status = async () => (await proposals.findById(workspace.id))?.status

describe("ResolveProposalActionUseCase", () => {
  it("approve: pending to approved, audited, and a second tap is idempotent", async () => {
    const [approve] = await approvable()
    expect((await tap(approve!)).kind).toBe("approved")
    expect(await status()).toBe("approved")
    expect(audit.actions).toContain("proposal_approved")
    expect(await tap(approve!)).toEqual({ kind: "already", status: "approved" })
    expect(audit.actions.filter((a) => a === "proposal_approved")).toHaveLength(
      1,
    )
  })

  it("simultaneous taps on Approve: only one wins", async () => {
    const [approve] = await approvable()
    const results = await Promise.all([1, 2, 3].map(() => tap(approve!)))
    expect(results.filter((r) => r.kind === "approved")).toHaveLength(1)
  })

  it("reject: pending to rejected; approving afterwards does not apply", async () => {
    const [approve, reject] = await approvable()
    expect((await tap(reject!)).kind).toBe("rejected")
    expect((await tap(approve!)).kind).toBe("already")
    expect(await status()).toBe("rejected")
    expect(audit.actions).toContain("proposal_rejected")
  })

  it("adjust closes the proposal (cannot be approved any more)", async () => {
    const [approve, , adjust] = await approvable()
    expect((await tap(adjust!)).kind).toBe("adjust")
    expect(await status()).toBe("rejected")
    expect((await tap(approve!)).kind).toBe("already")
  })

  it("workspace changed after the proposal: stale and expired", async () => {
    const [approve] = await approvable()
    workspaces.edit(workspace.directory, "a.txt", "something else")
    expect(await tap(approve!)).toEqual({ kind: "stale", reason: "changed" })
    expect(await status()).toBe("expired")
    expect(audit.actions).toContain("proposal_stale")
  })

  it("workspace now touching a blocked file: stale", async () => {
    const [approve] = await approvable()
    workspaces.edit(workspace.directory, ".env", "x")
    expect((await tap(approve!)).kind).toBe("stale")
  })

  it("full hash is compared, not just the 16-char prefix", async () => {
    const [approve] = await approvable()
    const proposal = (await proposals.findById(workspace.id))!
    // same 16-char prefix but a different tail: the recheck must still flag it
    const forged = proposal.diffHash.slice(0, 16) + "0".repeat(48)
    workspaces.getDiff = async () => ({
      diff: "d",
      hash: forged,
      files: ["a.txt"],
    })
    expect((await tap(approve!)).kind).toBe("stale")
  })

  it("invalid button: different hash, unknown id or bad format, with no effect", async () => {
    const [approve] = await approvable()
    const callback = (data: string) => resolve.execute({ callbackData: data })
    expect(await callback(`a:${workspace.id}:${"0".repeat(16)}`)).toEqual({
      kind: "invalid",
    })
    expect(await callback(`a:${"1".repeat(12)}:${"0".repeat(16)}`)).toEqual({
      kind: "invalid",
    })
    expect(await callback("junk")).toEqual({ kind: "invalid" })
    expect(await callback("a:../../x:y")).toEqual({ kind: "invalid" })
    expect(approve).toBeDefined()
    expect(await status()).toBe("pending")
  })

  it("tests failed: Approve asks for an extra confirmation; only confirm approves", async () => {
    const [approve] = await approvable("fail")
    const confirmation = await tap(approve!)
    if (confirmation.kind !== "confirm") throw new Error("expected confirm")
    expect(confirmation.buttons.map((b) => b.action)).toEqual([
      "confirm",
      "reject",
    ])
    expect(await status()).toBe("pending")
    expect((await tap(confirmation.buttons[0]!)).kind).toBe("approved")
  })

  it("workspace integrity broken: not approved and stays pending", async () => {
    const [approve] = await approvable()
    workspaces.integrityBroken = true
    expect(await tap(approve!)).toEqual({
      kind: "stale",
      reason: "unverifiable",
    })
    expect(await status()).toBe("pending")
  })
})
