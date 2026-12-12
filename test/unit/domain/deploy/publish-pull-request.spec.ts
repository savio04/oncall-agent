import { beforeEach, describe, expect, it } from "vitest"
import { Clock } from "@/core/clock"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import { DeployProgress } from "@/domain/deploy/application/deploy-progress"
import { DeployGuard } from "@/domain/deploy/application/services/deploy-guard"
import { PublishPullRequestUseCase } from "@/domain/deploy/application/use-cases/publish-pull-request"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { Proposal } from "@/domain/proposal/enterprise/entities/proposal"
import { InMemoryAuditRepository } from "../../../repositories/in-memory-audit-repository"
import { InMemoryProposalRepository } from "../../../repositories/in-memory-proposal-repository"
import { ciError, FakeCiGateway } from "../../../helpers/fake-ci-gateway"

const sha = "c".repeat(40)
const knownId = "0123456789ab"
const diffHash = "f".repeat(64)
const prefix = diffHash.slice(0, 16)

class FixedClock implements Clock {
  now() {
    return new Date("2026-01-01T00:00:00Z")
  }
}

let proposals: InMemoryProposalRepository
let audit: InMemoryAuditRepository
let ci: FakeCiGateway
let progress: DeployProgress[]

const onProgress = (update: DeployProgress) => {
  progress.push(update)
}

function build(workflowName: string | null = "deploy.yml") {
  const workflow = workflowName ?? undefined
  return new PublishPullRequestUseCase(
    proposals,
    audit,
    ci,
    new RecordAuditUseCase(audit, new FixedClock()),
    { baseBranch: "main", workflow },
    new DeployGuard(),
  )
}

const actions = () => audit.items.map((entry) => entry.action)

beforeEach(async () => {
  proposals = new InMemoryProposalRepository()
  audit = new InMemoryAuditRepository()
  ci = new FakeCiGateway()
  progress = []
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

describe("PublishPullRequestUseCase", () => {
  it("merges on the approved commit, dispatches the workflow and watches it to the end", async () => {
    const outcome = await build().execute({
      proposalId: knownId,
      hashPrefix: prefix,
      onProgress,
    })

    expect(ci.mergeInputs).toEqual([{ number: 9, headSha: sha }])
    expect(ci.dispatchedRefs).toEqual(["main"])
    expect(outcome).toEqual({
      kind: "completed",
      conclusion: "success",
      url: "u",
    })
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

  it("without a workflow only merges and reports a manual deploy", async () => {
    const outcome = await build(null).execute({
      proposalId: knownId,
      hashPrefix: prefix,
      onProgress,
    })

    expect(outcome).toEqual({
      kind: "merged_only",
      baseBranch: "main",
      sha: ci.mergedSha,
    })
    expect(ci.calls).toEqual(["merge"])
  })

  it("a refused merge goes back to pr_open, is audited, rethrown and does not dispatch", async () => {
    ci.failures.merge = ciError(deployErrorCodes.mergeNotAllowed)

    await expect(
      build().execute({ proposalId: knownId, hashPrefix: prefix }),
    ).rejects.toMatchObject({ code: deployErrorCodes.mergeNotAllowed })
    expect((await proposals.findById(knownId))?.status).toBe("pr_open")
    expect(actions()).toContain("merge_failed")
    expect(ci.calls).toEqual(["merge"])
  })

  it("double taps run a single merge", async () => {
    const useCase = build()
    const outcomes = await Promise.all([
      useCase.execute({ proposalId: knownId, hashPrefix: prefix }),
      useCase.execute({ proposalId: knownId, hashPrefix: prefix }),
      useCase.execute({ proposalId: knownId, hashPrefix: prefix }),
    ])

    expect(ci.calls.filter((call) => call === "merge")).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome.kind === "busy")).toHaveLength(
      2,
    )
  })

  it("a failing deploy reports its conclusion", async () => {
    ci.statuses = [{ status: "completed", conclusion: "failure", url: "u" }]

    const outcome = await build().execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })

    expect(outcome).toMatchObject({ kind: "completed", conclusion: "failure" })
    expect(actions()).toContain("deploy_failure")
  })

  it("a dispatch failure says the merge already happened", async () => {
    ci.failures.dispatch = ciError(deployErrorCodes.dispatchRejected)

    const outcome = await build().execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })

    expect(outcome).toMatchObject({
      kind: "deploy_failed",
      error: { code: deployErrorCodes.dispatchRejected },
    })
    expect(actions()).toEqual(
      expect.arrayContaining(["merged", "deploy_failed"]),
    )
  })

  it("watch timeout is reported and audited as deploy_timed_out", async () => {
    ci.statuses = [{ timedOut: true }]

    const outcome = await build().execute({
      proposalId: knownId,
      hashPrefix: prefix,
      onProgress,
    })

    expect(outcome).toEqual({ kind: "timed_out" })
    expect(progress.at(-1)).toEqual({ kind: "timed_out" })
    expect(actions()).toContain("deploy_timed_out")
  })

  it("reports when the dispatched run cannot be found", async () => {
    ci.runId = null

    const outcome = await build().execute({
      proposalId: knownId,
      hashPrefix: prefix,
    })

    expect(outcome).toEqual({ kind: "run_not_found" })
    expect(ci.calls).not.toContain("watch")
  })

  it("refuses without the approved commit, with a wrong hash, unknown proposal or already published", async () => {
    const useCase = build()

    expect(
      await useCase.execute({
        proposalId: knownId,
        hashPrefix: "0".repeat(16),
      }),
    ).toEqual({ kind: "invalid" })
    expect(
      await useCase.execute({ proposalId: "nope", hashPrefix: prefix }),
    ).toEqual({ kind: "invalid" })

    audit.items = []
    expect(
      await useCase.execute({ proposalId: knownId, hashPrefix: prefix }),
    ).toEqual({ kind: "no_approved_commit" })

    await proposals.transition(knownId, "pr_open", "merged")
    expect(
      await useCase.execute({ proposalId: knownId, hashPrefix: prefix }),
    ).toEqual({ kind: "not_ready", status: "merged" })
    expect(ci.calls).toEqual([])
  })
})
