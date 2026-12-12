import { inject, injectable } from "tsyringe"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { Proposal, TestsResult } from "../../enterprise/entities/proposal"
import { ProposalRepository } from "../repositories/proposal-repository"
import { Workspace, WorkspaceManager } from "../gateways/workspace-manager"
import type { ProposalButton } from "../services/callback-data"
import {
  analyzeFiles,
  findSymlinks,
  type BlockReason,
  type Finding,
  type FlagReason,
} from "../services/sensitive-files"

/** Above this the diff does not fit a Telegram review and is refused. */
export const maxDiffChars = 60_000

export interface PresentProposalUseCaseRequest {
  workspace: Workspace
  summary: string
  testsResult: TestsResult
  maxDiffChars?: number
}

export type PresentProposalUseCaseResponse =
  | { kind: "empty" }
  | { kind: "too_large"; fileCount: number }
  | { kind: "blocked"; blocked: Finding<BlockReason>[] }
  | {
      kind: "proposal"
      proposalId: string
      summary: string
      testsResult: TestsResult
      files: string[]
      /** Symlinks first, then sensitive-but-approvable files. */
      flagged: Finding<FlagReason>[]
      diff: string
      /** In display order: approve, reject, adjust. */
      buttons: ProposalButton[]
    }

/**
 * Analyzes the workspace diff and, if approvable, stores the pending
 * proposal. Only call after the agent has finished.
 */
@injectable()
export class PresentProposalUseCase {
  constructor(
    @inject("ProposalRepository")
    private readonly proposalRepository: ProposalRepository,
    @inject("WorkspaceManager")
    private readonly workspaceManager: WorkspaceManager,
    @inject(RecordAuditUseCase)
    private readonly recordAudit: RecordAuditUseCase,
  ) {}

  async execute({
    workspace,
    summary,
    testsResult,
    maxDiffChars: limit = maxDiffChars,
  }: PresentProposalUseCaseRequest): Promise<PresentProposalUseCaseResponse> {
    const { diff, hash, files } = await this.workspaceManager.getDiff(
      workspace.directory,
      workspace.baseSha,
    )
    const { blocked, flagged } = analyzeFiles(files)
    const refusal: PresentProposalUseCaseResponse | null = !diff.trim()
      ? { kind: "empty" }
      : diff.length > limit
        ? { kind: "too_large", fileCount: files.length }
        : blocked.length > 0
          ? { kind: "blocked", blocked }
          : null

    if (refusal) {
      // no proposal means nobody will ever reference this clone again
      this.discard(workspace)

      return refusal
    }

    const symlinks = findSymlinks(diff).map((file): Finding<FlagReason> => ({
      file,
      reason: "symlink",
    }))

    await this.proposalRepository.create(
      Proposal.create(
        {
          branch: workspace.branch,
          workspaceDir: workspace.directory,
          diffHash: hash,
          summary,
          testsResult,
          status: "pending",
          prNumber: null,
          baseSha: workspace.baseSha,
          createdAt: new Date(),
        },
        workspace.id,
      ),
    )
    await this.recordAudit.execute({
      action: "proposal_created",
      proposalId: workspace.id,
      sha: workspace.baseSha,
    })

    return {
      kind: "proposal",
      proposalId: workspace.id,
      summary,
      testsResult,
      files,
      flagged: [...symlinks, ...flagged],
      diff,
      buttons: (["approve", "reject", "adjust"] as const).map((action) => ({
        action,
        proposalId: workspace.id,
        diffHash: hash,
      })),
    }
  }

  private discard(workspace: Workspace) {
    try {
      this.workspaceManager.remove(workspace.directory)
    } catch {
      /* already gone */
    }
  }
}
