import { Entity } from "@/core/entity"

export type ProposalStatus =
  "pending" | "approved" | "rejected" | "pr_open" | "merged" | "expired"

export type TestsResult = "pass" | "fail" | "none"

export interface ProposalProps {
  branch: string
  /** Directory of the isolated clone holding the change. */
  workspaceDir: string
  diffHash: string
  summary: string
  testsResult: TestsResult
  status: ProposalStatus
  prNumber: number | null
  baseSha: string
  createdAt: Date
}

export class Proposal extends Entity<ProposalProps> {
  static create(props: ProposalProps, id: string) {
    return new Proposal(props, id)
  }

  get branch() {
    return this.props.branch
  }
  get workspaceDir() {
    return this.props.workspaceDir
  }
  get diffHash() {
    return this.props.diffHash
  }
  get summary() {
    return this.props.summary
  }
  get testsResult() {
    return this.props.testsResult
  }
  get status() {
    return this.props.status
  }
  get prNumber() {
    return this.props.prNumber
  }
  get baseSha() {
    return this.props.baseSha
  }
  get createdAt() {
    return this.props.createdAt
  }
}
