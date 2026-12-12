import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest"
import { Clock } from "@/core/clock"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { DeployConfig } from "@/domain/deploy/application/deploy-config"
import { DeployProgress } from "@/domain/deploy/application/deploy-progress"
import { DeployGuard } from "@/domain/deploy/application/services/deploy-guard"
import { ListDeploysUseCase } from "@/domain/deploy/application/use-cases/list-deploys"
import { PublishPullRequestUseCase } from "@/domain/deploy/application/use-cases/publish-pull-request"
import { RollbackDeployUseCase } from "@/domain/deploy/application/use-cases/rollback-deploy"
import { Proposal } from "@/domain/proposal/enterprise/entities/proposal"
import { OctokitCiGateway } from "@/infra/github/octokit-ci-gateway"
import { InMemoryAuditRepository } from "../repositories/in-memory-audit-repository"
import { InMemoryProposalRepository } from "../repositories/in-memory-proposal-repository"

const token = "ghp_SECRET123456789token"
const sha = "c".repeat(40)
const knownId = "0123456789ab"
const diffHash = "f".repeat(64)
const prefix = diffHash.slice(0, 16)

interface RecordedRequest {
  method: string
  url: string
  body: unknown
}

let server: Server
let baseUrl: string
let requests: RecordedRequest[]
let failures: Record<string, number>
let runs: string[] // run status at each poll

beforeAll(async () => {
  server = createServer(async (request, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    requests.push({
      method: request.method!,
      url: request.url!,
      body: text ? JSON.parse(text) : undefined,
    })
    const json = (status: number, body?: unknown) =>
      response
        .writeHead(status, { "content-type": "application/json" })
        .end(body === undefined ? "" : JSON.stringify(body))
    const url = request.url!

    for (const [fragment, status] of Object.entries(failures)) {
      if (url.includes(fragment))
        return json(status, { message: `bad ${token}` })
    }

    if (url.endsWith("/merge")) {
      return json(200, { merged: true, sha: "d".repeat(40), message: "ok" })
    }
    if (url.endsWith("/dispatches")) return json(204)
    if (url.includes("/rerun")) return json(201, {})
    if (
      url.includes("/workflows/deploy.yml/runs") &&
      url.includes("event=workflow_dispatch")
    ) {
      return json(200, {
        workflow_runs: [
          { id: 55, created_at: new Date(Date.now() + 1000).toISOString() },
        ],
      })
    }
    if (url.includes("/workflows/deploy.yml/runs")) {
      return json(200, {
        workflow_runs: [
          {
            id: 41,
            head_sha: "1".repeat(40),
            created_at: "2026-01-02T03:04:05Z",
            html_url: "u41",
          },
          {
            id: 40,
            head_sha: "2".repeat(40),
            created_at: "2026-01-01T00:00:00Z",
            html_url: "u40",
          },
        ],
      })
    }
    if (url.includes("/actions/runs/")) {
      const status = runs.length > 1 ? runs.shift()! : runs[0]!
      return json(200, {
        status:
          status === "success" || status === "failure" ? "completed" : status,
        conclusion:
          status === "success" || status === "failure" ? status : null,
        html_url: "https://github.com/x/actions/runs/55",
      })
    }
    json(404, {})
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))

class FixedClock implements Clock {
  now() {
    return new Date("2026-01-01T00:00:00Z")
  }
}

let proposals: InMemoryProposalRepository
let audit: InMemoryAuditRepository
let progress: DeployProgress[]

const onProgress = (update: DeployProgress) => {
  progress.push(update)
}

function build(workflowName: string | null = "deploy.yml") {
  const workflow = workflowName ?? undefined
  const gateway = new OctokitCiGateway({
    repo: "owner/name",
    token: token,
    baseBranch: "main",
    workflow,
    baseUrl,
    pollIntervalMs: 5,
    runTimeoutMs: 2000,
  })
  const deployConfig: DeployConfig = { baseBranch: "main", workflow }
  const guard = new DeployGuard()
  const recordAudit = new RecordAuditUseCase(audit, new FixedClock())

  return {
    publish: new PublishPullRequestUseCase(
      proposals,
      audit,
      gateway,
      recordAudit,
      deployConfig,
      guard,
    ),
    list: new ListDeploysUseCase(gateway, deployConfig),
    rollback: new RollbackDeployUseCase(gateway, recordAudit, guard),
  }
}

const actions = () => audit.items.map((entry) => entry.action)

beforeEach(async () => {
  requests = []
  failures = {}
  progress = []
  runs = ["queued", "in_progress", "success"]
  proposals = new InMemoryProposalRepository()
  audit = new InMemoryAuditRepository()
  await proposals.create(
    Proposal.create(
      {
        branch: "oncall/x-1",
        workspaceDir: "/w/x",
        diffHash: diffHash,
        summary: "s",
        testsResult: "pass",
        status: "pr_open",
        prNumber: 9,
        baseSha: "a".repeat(40),
        createdAt: new Date(),
      },
      knownId,
    ),
  )
  await audit.add(
    AuditEntry.create({
      at: new Date(),
      action: "pushed",
      proposalId: knownId,
      sha: sha,
      pr: null,
    }),
  )
})
afterEach(() => {
  expect(JSON.stringify(progress)).not.toContain(token)
})

describe("publish", () => {
  it("merges on the approved commit, dispatches the workflow and follows it to the end", async () => {
    const outcome = await build().publish.execute({
      proposalId: knownId,
      hashPrefix: prefix,
      onProgress,
    })

    expect(requests.find((r) => r.url.endsWith("/merge"))!.body).toMatchObject({
      sha: sha,
    })
    expect(requests.some((r) => r.url.endsWith("/dispatches"))).toBe(true)
    expect(outcome).toMatchObject({ kind: "completed", conclusion: "success" })
    expect(progress.map((update) => update.kind)).toEqual([
      "merged",
      "started",
      "in_progress",
      "completed",
    ])
    expect((await proposals.findById(knownId))?.status).toBe("merged")
    expect(actions()).toEqual(
      expect.arrayContaining(["merged", "deploy_dispatched", "deploy_success"]),
    )
  })

  it("without a workflow only merges, with a manual deploy outcome", async () => {
    const outcome = await build(null).publish.execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })

    expect(outcome).toMatchObject({ kind: "merged_only", baseBranch: "main" })
    expect(requests.some((r) => r.url.endsWith("/dispatches"))).toBe(false)
  })

  it("a refused merge (405) goes back to pr_open, exposes the code and does not dispatch", async () => {
    failures["/merge"] = 405

    await expect(
      build().publish.execute({ proposalId: knownId, hashPrefix: prefix }),
    ).rejects.toMatchObject({ code: "GITHUB_MERGE_NOT_ALLOWED" })
    expect((await proposals.findById(knownId))?.status).toBe("pr_open")
    expect(requests.some((r) => r.url.endsWith("/dispatches"))).toBe(false)
  })

  it("double taps: a single merge", async () => {
    const { publish } = build()

    await Promise.all([
      publish.execute({ proposalId: knownId, hashPrefix: prefix }),
      publish.execute({ proposalId: knownId, hashPrefix: prefix }),
      publish.execute({ proposalId: knownId, hashPrefix: prefix }),
    ])

    expect(requests.filter((r) => r.url.endsWith("/merge"))).toHaveLength(1)
  })

  it("a failing deploy reports the conclusion; a dispatch failure says the merge already happened", async () => {
    runs = ["failure"]
    const first = await build().publish.execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })
    expect(first).toMatchObject({ kind: "completed", conclusion: "failure" })

    await proposals.transition(knownId, "merged", "pr_open")
    failures["/dispatches"] = 422
    const second = await build().publish.execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })
    expect(second).toMatchObject({
      kind: "deploy_failed",
      error: { code: "GITHUB_DISPATCH_REJECTED" },
    })
    expect(JSON.stringify(second)).not.toContain(token)
  })

  it("no approved commit in the audit, wrong hash or already published: no merge", async () => {
    const { publish } = build()

    await publish.execute({ proposalId: knownId, hashPrefix: "0".repeat(16) })
    await publish.execute({ proposalId: "junk", hashPrefix: prefix })
    await proposals.transition(knownId, "pr_open", "merged")
    await publish.execute({ proposalId: knownId, hashPrefix: prefix })

    expect(requests).toHaveLength(0)
  })
})

describe("rollback", () => {
  it("lists the deploys and only runs after confirmation", async () => {
    const { list, rollback } = build()

    const { deploys } = await list.execute()
    expect(deploys).toHaveLength(2)
    expect(deploys[0]).toMatchObject({ runId: 41, sha: "1".repeat(40) })

    const first = await rollback.execute({ runId: "41" })
    expect(first).toEqual({ kind: "needs_confirmation", deploy: { runId: 41 } })
    expect(requests.some((r) => r.url.includes("/rerun"))).toBe(false)

    runs = ["in_progress", "success"]
    const outcome = await rollback.execute({
      runId: "41",
      confirmed: true,
      onProgress,
    })

    expect(
      requests.some(
        (r) => r.method === "POST" && r.url.includes("/runs/41/rerun"),
      ),
    ).toBe(true)
    expect(outcome).toMatchObject({ kind: "completed", conclusion: "success" })
    expect(progress[0]).toEqual({ kind: "started", runId: 41 })
    expect(actions()).toEqual(
      expect.arrayContaining(["rollback_started", "rollback_success"]),
    )
  })

  it("without a workflow it refuses to list; a GitHub error exposes its code without the token", async () => {
    await expect(build(null).list.execute()).rejects.toMatchObject({
      code: "DEPLOY_WORKFLOW_NOT_CONFIGURED",
    })

    failures["/rerun"] = 403
    const error = await build()
      .rollback.execute({ runId: "41", confirmed: true })
      .catch((caught: Error) => caught)
    expect(error).toMatchObject({ code: "GITHUB_RERUN_FORBIDDEN" })
    expect((error as Error).message).not.toContain(token)
  })

  it("an invalid run id is refused without network", async () => {
    await expect(
      build().rollback.execute({ runId: "12abc", confirmed: true }),
    ).rejects.toMatchObject({ code: "DEPLOY_INVALID_RUN_ID" })
    expect(requests).toHaveLength(0)
  })
})
