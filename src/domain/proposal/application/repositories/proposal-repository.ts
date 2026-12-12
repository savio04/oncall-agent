import { Proposal, ProposalStatus } from "../../enterprise/entities/proposal"

export abstract class ProposalRepository {
  abstract create(proposal: Proposal): Promise<void>
  abstract findById(id: string): Promise<Proposal | null>
  abstract listByStatus(statuses: ProposalStatus[]): Promise<Proposal[]>
  /**
   * Compare-and-set: changes the status only if it is currently `from`
   * (makes double taps on a button idempotent). Optionally records the PR
   * number. Returns true if the row changed.
   */
  abstract transition(
    id: string,
    from: ProposalStatus,
    to: ProposalStatus,
    prNumber?: number,
  ): Promise<boolean>
}
