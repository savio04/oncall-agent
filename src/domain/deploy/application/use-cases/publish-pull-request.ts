import { inject, injectable } from "tsyringe"
import { AuditRepository } from "@/domain/audit/application/repositories/audit-repository"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { ProposalRepository } from "@/domain/proposal/application/repositories/proposal-repository"
import { CiGateway } from "../gateways/ci-gateway"
import type { DeployConfig } from "../deploy-config"
import { DeployFailure, OnDeployProgress } from "../deploy-progress"
import { DeployGuard } from "../services/deploy-guard"
import { followRun, runEndLabel, toFailure } from "../services/follow-run"

interface PublishPullRequestUseCaseRequest {
  proposalId: string
  /** Prefix of the proposal diff hash carried by the button. */
  hashPrefix: string
  onProgress?: OnDeployProgress
}

export type PublishPullRequestOutcome =
  | { kind: "invalid" }
  | { kind: "not_ready"; status: string }
  | { kind: "busy" }
  | { kind: "no_approved_commit" }
  | { kind: "already_published" }
  /** Merged, but no workflow configured: the owner deploys manually. */
  | { kind: "merged_only"; baseBranch: string; sha: string }
  | { kind: "completed"; conclusion: string | null; url: string }
  | { kind: "timed_out" }
  /** Workflow dispatched but its run could not be found to follow. */
  | { kind: "run_not_found" }
  /** The merge happened; dispatching or watching the deploy failed. */
  | { kind: "deploy_failed"; error: DeployFailure }

/**
 * Publish = merge locked to the sha pushed for the proposal, then (if a
 * workflow is configured) dispatch it, find its run and watch it.
 */
@injectable()
export class PublishPullRequestUseCase {
  constructor(
    @inject("ProposalRepository")
    private readonly proposalRepository: ProposalRepository,
    @inject("AuditRepository")
    private readonly auditRepository: AuditRepository,
    @inject("CiGateway") private readonly ciGateway: CiGateway,
    @inject(RecordAuditUseCase)
    private readonly recordAudit: RecordAuditUseCase,
    @inject("DeployConfig") private readonly deployConfig: DeployConfig,
    @inject("DeployGuard") private readonly deployGuard: DeployGuard,
  ) {}

  async execute({
    proposalId,
    hashPrefix,
    onProgress = () => undefined,
  }: PublishPullRequestUseCaseRequest): Promise<PublishPullRequestOutcome> {
    const proposal = await this.proposalRepository.findById(proposalId)

    if (!proposal || !hashPrefix || !proposal.diffHash.startsWith(hashPrefix)) {
      return { kind: "invalid" }
    }

    const prNumber = proposal.prNumber

    if (proposal.status !== "pr_open" || prNumber === null) {
      return { kind: "not_ready", status: proposal.status }
    }

    if (!this.deployGuard.tryAcquire()) return { kind: "busy" }

    try {
      // The commit the owner approved is the one that was pushed (audit "pushed").
      const recent = await this.auditRepository.listRecent(500)
      const headSha = recent.find(
        (entry) =>
          entry.action === "pushed" && entry.proposalId === proposal.id,
      )?.sha

      if (!headSha) return { kind: "no_approved_commit" }

      // Double tap: only one caller moves pr_open -> merged.
      const claimed = await this.proposalRepository.transition(
        proposal.id,
        "pr_open",
        "merged",
      )

      if (!claimed) return { kind: "already_published" }

      const { baseBranch, workflow } = this.deployConfig

      let mergedSha: string

      try {
        const merged = await this.ciGateway.mergePullRequest({
          number: prNumber,
          headSha,
        })
        mergedSha = merged.sha
      } catch (error) {
        // Not merged: it can be tried again.
        await this.proposalRepository.transition(
          proposal.id,
          "merged",
          "pr_open",
        )
        await this.recordAudit.execute({
          action: "merge_failed",
          proposalId: proposal.id,
          pr: prNumber,
        })
        throw error
      }

      await this.recordAudit.execute({
        action: "merged",
        proposalId: proposal.id,
        sha: mergedSha,
        pr: prNumber,
      })
      await onProgress({ kind: "merged", baseBranch, sha: mergedSha })

      if (!workflow) {
        return { kind: "merged_only", baseBranch, sha: mergedSha }
      }

      try {
        const { dispatchedAt } =
          await this.ciGateway.dispatchWorkflow(baseBranch)
        await this.recordAudit.execute({
          action: "deploy_dispatched",
          proposalId: proposal.id,
        })

        const runId = await this.ciGateway.findRun(dispatchedAt)

        if (runId === null) return { kind: "run_not_found" }

        await onProgress({ kind: "started", runId })

        const end = await followRun(this.ciGateway, runId, onProgress)
        await this.recordAudit.execute({
          action: `deploy_${runEndLabel(end)}`,
          proposalId: proposal.id,
        })

        return end.timedOut
          ? { kind: "timed_out" }
          : { kind: "completed", conclusion: end.conclusion, url: end.url }
      } catch (error) {
        await this.recordAudit.execute({
          action: "deploy_failed",
          proposalId: proposal.id,
        })
        return { kind: "deploy_failed", error: toFailure(error) }
      }
    } finally {
      this.deployGuard.release()
    }
  }
}
