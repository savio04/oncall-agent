import { inject, injectable } from "tsyringe"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { Proposal, ProposalStatus } from "../../enterprise/entities/proposal"
import { ProposalRepository } from "../repositories/proposal-repository"
import { WorkspaceManager } from "../gateways/workspace-manager"
import {
  parseCallbackData,
  type ProposalButton,
} from "../services/callback-data"
import { analyzeFiles } from "../services/sensitive-files"

export interface ResolveProposalActionUseCaseRequest {
  callbackData: string
}

export type ResolveProposalActionUseCaseResponse =
  | { kind: "invalid" }
  | { kind: "already"; status?: ProposalStatus }
  | { kind: "rejected" }
  | { kind: "adjust" }
  /** `unverifiable`: the clone could not be checked; `changed`: diff/blocked files differ. */
  | { kind: "stale"; reason: "unverifiable" | "changed" }
  | { kind: "confirm"; proposalId: string; buttons: ProposalButton[] }
  | { kind: "approved"; proposal: Proposal }

/**
 * Buttons: approve, confirm (tests failed), reject, adjust. Valid only for
 * the pending proposal and the same diff: the diff is re-read and compared
 * with the FULL hash. Approving only flips pending to approved (idempotent);
 * push and PR are up to whoever receives `approved`.
 */
@injectable()
export class ResolveProposalActionUseCase {
  constructor(
    @inject("ProposalRepository")
    private readonly proposalRepository: ProposalRepository,
    @inject("WorkspaceManager")
    private readonly workspaceManager: WorkspaceManager,
    @inject(RecordAuditUseCase)
    private readonly recordAudit: RecordAuditUseCase,
  ) {}

  async execute({
    callbackData,
  }: ResolveProposalActionUseCaseRequest): Promise<ResolveProposalActionUseCaseResponse> {
    const parsed = parseCallbackData(callbackData)
    if (!parsed) return { kind: "invalid" }
    const { action, proposalId, hashPrefix } = parsed

    const proposal = await this.proposalRepository.findById(proposalId)
    if (!proposal || !proposal.diffHash.startsWith(hashPrefix)) {
      return { kind: "invalid" }
    }
    if (proposal.status !== "pending") {
      return { kind: "already", status: proposal.status }
    }

    if (action === "reject" || action === "adjust") {
      // adjusting becomes a new fix request: this proposal is closed (and the
      // clone cleaned later) so it cannot stay approvable
      const changed = await this.proposalRepository.transition(
        proposalId,
        "pending",
        "rejected",
      )
      if (!changed) return { kind: "already" }
      await this.recordAudit.execute({
        action: "proposal_rejected",
        proposalId,
      })

      return { kind: action === "reject" ? "rejected" : "adjust" }
    }

    // approve: check that the clone still has exactly what the owner saw
    let current
    try {
      current = await this.workspaceManager.getDiff(
        proposal.workspaceDir,
        proposal.baseSha,
      )
    } catch {
      return { kind: "stale", reason: "unverifiable" }
    }
    const newlyBlocked = analyzeFiles(current.files).blocked.length > 0
    if (current.hash !== proposal.diffHash || newlyBlocked) {
      await this.proposalRepository.transition(proposalId, "pending", "expired")
      await this.recordAudit.execute({ action: "proposal_stale", proposalId })

      return { kind: "stale", reason: "changed" }
    }

    if (action === "approve" && proposal.testsResult === "fail") {
      const diffHash = proposal.diffHash

      return {
        kind: "confirm",
        proposalId,
        buttons: [
          { action: "confirm", proposalId, diffHash },
          { action: "reject", proposalId, diffHash },
        ],
      }
    }

    const changed = await this.proposalRepository.transition(
      proposalId,
      "pending",
      "approved",
    )
    if (!changed) return { kind: "already" }
    await this.recordAudit.execute({
      action: "proposal_approved",
      proposalId,
      sha: proposal.baseSha,
    })

    const { id, ...props } = proposal.toRecord()

    return {
      kind: "approved",
      proposal: Proposal.create({ ...props, status: "approved" }, id),
    }
  }
}
