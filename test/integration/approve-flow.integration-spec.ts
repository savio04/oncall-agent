import { execFileSync } from "node:child_process"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"
import { Workspace } from "@/domain/proposal/application/gateways/workspace-manager"
import { encodeCallbackData } from "@/domain/proposal/application/services/callback-data"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { PublishApprovedProposalUseCase } from "@/domain/proposal/application/use-cases/publish-approved-proposal"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import { GitWorkspaceManager } from "@/infra/git/git-workspace-manager"
import { OctokitPullRequestGateway } from "@/infra/github/octokit-pull-request-gateway"
import { InMemoryProposalRepository } from "../repositories/in-memory-proposal-repository"
import { FakeRecordAudit } from "../helpers/fake-record-audit"

const environment = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, env: environment, encoding: "utf8" }).trim()
const token = "ghp_SECRET123456789token"

let server: Server
let baseUrl: string
let requests: { method: string; url: string }[]
let baseSha: string
let prFails: boolean

beforeAll(async () => {
  server = createServer((request, response) => {
    requests.push({ method: request.method!, url: request.url! })
    const json = (status: number, body: unknown) =>
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(body))
    if (request.url!.includes("/branches/"))
      return json(200, { commit: { sha: baseSha } })
    if (request.method === "GET") return json(200, [])
    if (prFails) return json(500, { message: `failed with ${token}` })
    json(201, { number: 9, html_url: "https://github.com/owner/name/pull/9" })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))

let root: string
let bare: string
let workspace: Workspace
let proposals: InMemoryProposalRepository
let audit: FakeRecordAudit
let publish: PublishApprovedProposalUseCase
let proposalId: string

beforeEach(async () => {
  requests = []
  prFails = false
  root = mkdtempSync(join(tmpdir(), "oncall-appr-"))
  const origin = join(root, "origin")
  bare = join(root, "remote.git")
  mkdirSync(origin)
  git(origin, "init", "-q", "-b", "main")
  git(origin, "config", "user.email", "t@t")
  git(origin, "config", "user.name", "t")
  writeFileSync(join(origin, "a.txt"), "one\n")
  git(origin, "add", "-A")
  git(origin, "commit", "-q", "-m", "initial")
  execFileSync("git", ["init", "-q", "--bare", bare], { env: environment })
  git(origin, "remote", "add", "origin", bare)
  const manager = new GitWorkspaceManager(join(root, "work"), origin)
  workspace = await manager.create("bug")
  baseSha = workspace.baseSha
  proposals = new InMemoryProposalRepository()
  audit = new FakeRecordAudit()
  const gateway = new OctokitPullRequestGateway({
    repo: "owner/name",
    token: token,
    baseBranch: "main",
    baseUrl,
    remote: "origin",
  })
  publish = new PublishApprovedProposalUseCase(
    proposals,
    manager,
    gateway,
    audit.asUseCase(),
  )

  writeFileSync(join(workspace.directory, "a.txt"), "one\nchanged\n")
  const presented = await new PresentProposalUseCase(
    proposals,
    manager,
    audit.asUseCase(),
  ).execute({
    workspace,
    summary: "Fix the bug\n\ndetails",
    testsResult: "pass",
  })
  if (presented.kind !== "proposal") throw new Error("proposal")
  const resolved = await new ResolveProposalActionUseCase(
    proposals,
    manager,
    audit.asUseCase(),
  ).execute({
    callbackData: encodeCallbackData(presented.buttons[0]!),
  })
  if (resolved.kind !== "approved") throw new Error("approve")
  proposalId = resolved.proposal.id
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe("PublishApprovedProposalUseCase", () => {
  it("same base: commits, pushes the branch and opens the PR; proposal becomes pr_open", async () => {
    const result = await publish.execute({ proposalId })
    expect(result).toEqual({
      kind: "pr",
      number: 9,
      url: "https://github.com/owner/name/pull/9",
      alreadyExisted: false,
    })
    const proposal = (await proposals.findById(proposalId))!
    expect(git(bare, "rev-parse", `refs/heads/${proposal.branch}`)).toBe(
      git(workspace.directory, "rev-parse", "HEAD"),
    )
    expect(proposal).toMatchObject({ status: "pr_open", prNumber: 9 })
    expect(proposal.branch).toMatch(/^oncall\//)
    expect(audit.actions).toEqual(
      expect.arrayContaining(["pushed", "pr_opened"]),
    )
  })

  it("base moved: expires, warns and does not push or open a PR", async () => {
    baseSha = "f".repeat(40)
    const result = await publish.execute({ proposalId })
    expect(result.kind).toBe("base_moved")
    expect((await proposals.findById(proposalId))?.status).toBe("expired")
    expect(git(bare, "branch", "--list")).toBe("")
    expect(requests.some((request) => request.method === "POST")).toBe(false)
  })

  it("PR failure: back to pending, error without the token, and the retry reuses the commit", async () => {
    prFails = true
    const result = await publish.execute({ proposalId })
    expect(result.kind).toBe("failed")
    expect(JSON.stringify(result)).not.toContain(token)
    expect((await proposals.findById(proposalId))?.status).toBe("pending")

    const commitBefore = git(workspace.directory, "rev-parse", "HEAD")
    prFails = false
    expect(await proposals.transition(proposalId, "pending", "approved")).toBe(
      true,
    )
    expect((await publish.execute({ proposalId })).kind).toBe("pr")
    expect(git(workspace.directory, "rev-parse", "HEAD")).toBe(commitBefore)
  })

  it("a proposal that is not approved: does nothing", async () => {
    await proposals.transition(proposalId, "approved", "pending")
    expect(await publish.execute({ proposalId })).toEqual({
      kind: "failed",
      reason: "not_approved",
    })
    expect(requests).toHaveLength(0)
  })
})
