import { execFileSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Workspace } from "@/domain/proposal/application/gateways/workspace-manager"
import {
  encodeCallbackData,
  ProposalButton,
} from "@/domain/proposal/application/services/callback-data"
import { CleanupWorkspacesUseCase } from "@/domain/proposal/application/use-cases/cleanup-workspaces"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import { Proposal } from "@/domain/proposal/enterprise/entities/proposal"
import { GitWorkspaceManager } from "@/infra/git/git-workspace-manager"
import { InMemoryProposalRepository } from "../repositories/in-memory-proposal-repository"
import { FakeRecordAudit } from "../helpers/fake-record-audit"

const environment = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: environment, encoding: "utf8" }).trim()

let root: string
let workspacesDirectory: string
let workspace: Workspace
let manager: GitWorkspaceManager
let proposals: InMemoryProposalRepository
let audit: FakeRecordAudit
let present: PresentProposalUseCase
let resolve: ResolveProposalActionUseCase

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "oncall-prop-"))
  const origin = join(root, "origin")
  workspacesDirectory = join(root, "work")
  mkdirSync(origin)
  git(origin, "init", "-q", "-b", "main")
  git(origin, "config", "user.email", "t@t")
  git(origin, "config", "user.name", "t")
  writeFileSync(join(origin, "a.txt"), "one\n")
  git(origin, "add", "-A")
  git(origin, "commit", "-q", "-m", "initial")
  manager = new GitWorkspaceManager(workspacesDirectory, origin)
  workspace = await manager.create("bug")
  proposals = new InMemoryProposalRepository()
  audit = new FakeRecordAudit()
  present = new PresentProposalUseCase(proposals, manager, audit.asUseCase())
  resolve = new ResolveProposalActionUseCase(
    proposals,
    manager,
    audit.asUseCase(),
  )
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const change = (file = "a.txt", text = "one\nchanged\n") =>
  writeFileSync(join(workspace.directory, file), text)
const propose = (testsResult: "pass" | "fail" | "none" = "pass") =>
  present.execute({ workspace, summary: "Fix the bug", testsResult })
async function approvable(testsResult: "pass" | "fail" | "none" = "pass") {
  change()
  const result = await propose(testsResult)
  if (result.kind !== "proposal") throw new Error("expected a proposal")

  return result
}
const tap = (button: ProposalButton) =>
  resolve.execute({ callbackData: encodeCallbackData(button) })
const status = async () => (await proposals.findById(workspace.id))?.status

describe("present", () => {
  it("normal proposal: stored as pending, shows files and diff, 3 buttons with callback_data <= 64 bytes", async () => {
    const result = await approvable()
    expect(result.summary).toContain("Fix the bug")
    expect(result.files).toEqual(["a.txt"])
    expect(result.diff).toContain("+changed")
    expect(result.buttons.map((button) => button.action)).toEqual([
      "approve",
      "reject",
      "adjust",
    ])
    for (const button of result.buttons) {
      expect(Buffer.byteLength(encodeCallbackData(button))).toBeLessThanOrEqual(
        64,
      )
    }
    expect(await status()).toBe("pending")
  })

  it("no change: does not create a proposal", async () => {
    expect((await propose()).kind).toBe("empty")
    expect(await proposals.findById(workspace.id)).toBeNull()
  })

  it("blocked file: refuses and does not create a proposal", async () => {
    change(".env", "TOKEN=1\n")
    const result = await propose()
    expect(result.kind).toBe("blocked")
    expect(JSON.stringify(result)).toContain(".env")
    expect(await proposals.findById(workspace.id)).toBeNull()
  })

  it("names outside the old list are also blocked", async () => {
    change("service-account.json", "{}")
    expect((await propose()).kind).toBe("blocked")
  })

  it("diff too large: refuses", async () => {
    change("a.txt", "x".repeat(500))
    const result = await present.execute({
      workspace,
      summary: "s",
      testsResult: "none",
      maxDiffChars: 100,
    })
    expect(result.kind).toBe("too_large")
  })

  it("flags a sensitive-but-approvable file and a new symlink", async () => {
    change("package.json", "{}\n")
    symlinkSync("/etc/passwd", join(workspace.directory, "link"))
    const result = await propose()
    if (result.kind !== "proposal") throw new Error("expected a proposal")
    expect(result.flagged).toEqual([
      { file: "link", reason: "symlink" },
      { file: "package.json", reason: "package_manifest" },
    ])
  })
})

describe("resolve", () => {
  it("approve: pending to approved, audits, and the second tap is idempotent", async () => {
    const { buttons } = await approvable()
    const result = await tap(buttons[0]!)
    expect(result.kind).toBe("approved")
    expect(await status()).toBe("approved")
    expect(audit.actions).toContain("proposal_approved")
    expect((await tap(buttons[0]!)).kind).toBe("already")
    expect(
      audit.actions.filter((action) => action === "proposal_approved"),
    ).toHaveLength(1)
  })

  it("simultaneous taps on Approve: only one wins", async () => {
    const { buttons } = await approvable()
    const results = await Promise.all([1, 2, 3].map(() => tap(buttons[0]!)))
    expect(results.filter((result) => result.kind === "approved")).toHaveLength(
      1,
    )
  })

  it("reject: pending to rejected; approving afterwards does not apply", async () => {
    const { buttons } = await approvable()
    expect((await tap(buttons[1]!)).kind).toBe("rejected")
    expect((await tap(buttons[0]!)).kind).toBe("already")
    expect(await status()).toBe("rejected")
  })

  it("workspace changed after the proposal: approve becomes 'stale' and expires", async () => {
    const { buttons } = await approvable()
    change("a.txt", "one\nsomething else\n")
    expect((await tap(buttons[0]!)).kind).toBe("stale")
    expect(await status()).toBe("expired")
  })

  it("workspace now touching a blocked file: stale", async () => {
    const { buttons } = await approvable()
    change(".env", "x\n")
    expect((await tap(buttons[0]!)).kind).toBe("stale")
  })

  it("button with a different hash, unknown id or bad format: invalid, no effect", async () => {
    await approvable()
    const callback = (callbackData: string) => resolve.execute({ callbackData })
    expect((await callback(`a:${workspace.id}:${"0".repeat(16)}`)).kind).toBe(
      "invalid",
    )
    expect((await callback(`a:${"1".repeat(12)}:${"0".repeat(16)}`)).kind).toBe(
      "invalid",
    )
    expect((await callback("junk")).kind).toBe("invalid")
    expect((await callback("a:../../x:y")).kind).toBe("invalid")
    expect(await status()).toBe("pending")
  })

  it("tests failed: Approve asks for an extra confirmation; only the confirm button approves", async () => {
    const { buttons } = await approvable("fail")
    const confirmation = await tap(buttons[0]!)
    if (confirmation.kind !== "confirm") throw new Error("expected confirm")
    expect(await status()).toBe("pending")
    expect((await tap(confirmation.buttons[0]!)).kind).toBe("approved")
  })

  it("adjust closes the proposal (it can no longer be approved)", async () => {
    const { buttons } = await approvable()
    expect((await tap(buttons[2]!)).kind).toBe("adjust")
    expect(await status()).toBe("rejected")
    expect((await tap(buttons[0]!)).kind).toBe("already")
  })

  it("workspace integrity broken (.git/config changed): does not approve", async () => {
    const { buttons } = await approvable()
    writeFileSync(
      join(workspace.directory, ".git", "config"),
      "[core]\n\tfsmonitor = x\n",
    )
    expect(await tap(buttons[0]!)).toEqual({
      kind: "stale",
      reason: "unverifiable",
    })
    expect(await status()).toBe("pending")
  })
})

describe("cleanup with a real workspace manager", () => {
  const closed = (
    directory: string,
    id: string,
    status: "rejected" | "pending",
  ) =>
    Proposal.create(
      {
        branch: "b",
        workspaceDir: directory,
        diffHash: "h",
        summary: "s",
        testsResult: "none",
        status,
        prNumber: null,
        baseSha: "x",
        createdAt: new Date(),
      },
      id,
    )

  it("deletes the clone of a closed proposal and keeps the open one", async () => {
    const other = await manager.create("other")
    await proposals.create(
      closed(workspace.directory, workspace.id, "rejected"),
    )
    await proposals.create(closed(other.directory, other.id, "pending"))
    const cleanup = new CleanupWorkspacesUseCase(proposals, manager)
    expect(await cleanup.execute()).toBe(1)
    expect(existsSync(workspace.directory)).toBe(false)
    expect(existsSync(other.directory)).toBe(true)
  })

  it("does not delete a clone that points outside the workspaces dir", async () => {
    const outside = join(root, "outside")
    mkdirSync(outside)
    await proposals.create(closed(outside, "a".repeat(12), "rejected"))
    expect(
      await new CleanupWorkspacesUseCase(proposals, manager).execute(),
    ).toBe(0)
    expect(existsSync(outside)).toBe(true)
  })
})
