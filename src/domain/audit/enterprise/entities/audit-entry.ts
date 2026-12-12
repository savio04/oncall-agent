import { Entity } from "@/core/entity"

export interface AuditEntryProps {
  at: Date
  action: string
  proposalId: string | null
  sha: string | null
  pr: number | null
}

export class AuditEntry extends Entity<AuditEntryProps> {
  static create(props: AuditEntryProps, id?: string) {
    return new AuditEntry(props, id)
  }

  get at() {
    return this.props.at
  }
  get action() {
    return this.props.action
  }
  get proposalId() {
    return this.props.proposalId
  }
  get sha() {
    return this.props.sha
  }
  get pr() {
    return this.props.pr
  }
}
