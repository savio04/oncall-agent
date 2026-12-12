import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { ProposalRepository } from "../repositories/proposal-repository"
import { PullRequestGateway } from "../gateways/pull-request-gateway"
import { WorkspaceManager } from "../gateways/workspace-manager"
import { proposalErrorCodes } from "../proposal-error-codes"

export interface PublishApprovedProposalUseCaseRequest {
  proposalId: string
}

export type PublishApprovedProposalUseCaseResponse =
  | { kind: "pr"; number: number; url: string; alreadyExisted: boolean }
  | { kind: "base_moved"; currentSha: string }
  | {
      kind: "failed"
      /** `not_approved`: nothing was done; `error`: rolled back to pending. */
      reason: "not_approved" | "error"
      error?: {
        code: string
        message: string
        details?: Record<string, unknown>
      }
    }

/**
 * After Approve (proposal already `approved`, flipped atomically by
 * ResolveProposalAction): checks the base did not move, commits, pushes and
 * opens the PR. If the base moved the proposal expires before any push. If
 * anything fails it goes back to `pending` so the owner can retry (same diff).
 * The token only reaches the adapters, which mask it; it is never logged here.
 */
@injectable()
export class PublishApprovedProposalUseCase {
  constructor(
    @inject("ProposalRepository")
    private readonly proposalRepository: ProposalRepository,
    @inject("WorkspaceManager")
    private readonly workspaceManager: WorkspaceManager,
    @inject("PullRequestGateway")
    private readonly pullRequestGateway: PullRequestGateway,
    @inject(RecordAuditUseCase)
    private readonly recordAudit: RecordAuditUseCase,
  ) {}

  async execute({
    proposalId,
  }: PublishApprovedProposalUseCaseRequest): Promise<PublishApprovedProposalUseCaseResponse> {
    const proposal = await this.proposalRepository.findById(proposalId)
    if (!proposal || proposal.status !== "approved") {
      return { kind: "failed", reason: "not_approved" }
    }

    try {
      const currentSha = await this.pullRequestGateway.getBaseSha()
      if (currentSha !== proposal.baseSha) {
        await this.proposalRepository.transition(
          proposalId,
          "approved",
          "expired",
        )
        await this.recordAudit.execute({
          action: "base_moved",
          proposalId,
          sha: currentSha,
        })

        return { kind: "base_moved", currentSha }
      }

      // if an earlier publish failed after the commit, reuse it instead of committing again
      const head = (
        await this.workspaceManager.getHead(proposal.workspaceDir)
      ).trim()
      const firstLine = proposal.summary.split("\n")[0]!
      const sha =
        head === proposal.baseSha
          ? await this.workspaceManager.commit(
              proposal.workspaceDir,
              `${firstLine.slice(0, 70)}\n\nProposal ${proposal.id}, approved by the owner.`,
            )
          : head
      await this.pullRequestGateway.pushBranch(
        proposal.workspaceDir,
        proposal.branch,
      )
      await this.recordAudit.execute({
        action: "pushed",
        proposalId,
        sha,
      })

      const pullRequest = await this.pullRequestGateway.openPullRequest({
        head: proposal.branch,
        title: firstLine.slice(0, 100),
        body: `${proposal.summary}\n\nTests: ${proposal.testsResult}\n\nOpened by oncall-agent after owner approval (proposal ${proposal.id}).`,
      })
      await this.proposalRepository.transition(
        proposalId,
        "approved",
        "pr_open",
        pullRequest.number,
      )
      await this.recordAudit.execute({
        action: "pr_opened",
        proposalId,
        sha,
        pr: pullRequest.number,
      })

      return {
        kind: "pr",
        number: pullRequest.number,
        url: pullRequest.url,
        alreadyExisted: pullRequest.alreadyExisted,
      }
    } catch (error) {
      await this.proposalRepository.transition(
        proposalId,
        "approved",
        "pending",
      )
      await this.recordAudit.execute({
        action: "publish_failed",
        proposalId,
      })

      return {
        kind: "failed",
        reason: "error",
        error:
          error instanceof AppError
            ? {
                code: error.code,
                message: error.message,
                details: error.details,
              }
            : {
                code: proposalErrorCodes.publishFailed,
                message: (error as Error).message,
              },
      }
    }
  }
}
