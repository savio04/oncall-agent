import {
  Proposal,
  ProposalStatus,
} from "@/domain/proposal/enterprise/entities/proposal"
import { ProposalRepository } from "@/domain/proposal/application/repositories/proposal-repository"

export class InMemoryProposalRepository implements ProposalRepository {
  items = new Map<string, Proposal>()

  async create(proposal: Proposal) {
    this.items.set(proposal.id, proposal)
  }

  async findById(id: string) {
    return this.items.get(id) ?? null
  }

  async listByStatus(statuses: ProposalStatus[]) {
    return [...this.items.values()].filter((p) => statuses.includes(p.status))
  }

  async transition(
    id: string,
    from: ProposalStatus,
    to: ProposalStatus,
    prNumber?: number,
  ) {
    const current = this.items.get(id)
    if (!current || current.status !== from) return false
    this.items.set(
      id,
      Proposal.create(
        {
          ...current.toRecord(),
          status: to,
          prNumber: prNumber ?? current.prNumber,
        },
        id,
      ),
    )
    return true
  }
}
