import { inject, injectable } from "tsyringe"
import { ProposalRepository } from "../repositories/proposal-repository"
import { WorkspaceManager } from "../gateways/workspace-manager"

/**
 * Deletes the clones of closed proposals (rejected, expired or merged).
 * Pending, approved or PR-open proposals keep theirs (they may still be
 * approved or adjusted). Returns how many were deleted; a failure on one
 * clone does not stop the others.
 */
@injectable()
export class CleanupWorkspacesUseCase {
  constructor(
    @inject("ProposalRepository")
    private readonly proposalRepository: ProposalRepository,
    @inject("WorkspaceManager")
    private readonly workspaceManager: WorkspaceManager,
  ) {}

  async execute(): Promise<number> {
    let removed = 0
    const closed = await this.proposalRepository.listByStatus([
      "rejected",
      "expired",
      "merged",
    ])
    for (const proposal of closed) {
      if (!this.workspaceManager.exists(proposal.workspaceDir)) continue
      try {
        this.workspaceManager.remove(proposal.workspaceDir)
        removed++
      } catch {
        /* outside the workspaces dir or already gone: do not force */
      }
    }

    return removed
  }
}
