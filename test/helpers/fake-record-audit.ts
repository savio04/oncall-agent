import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"

export interface RecordedAudit {
  action: string
  proposalId?: string
  sha?: string
  pr?: number
}

/** Collects audit entries instead of persisting them. */
export class FakeRecordAudit {
  entries: RecordedAudit[] = []

  async execute(input: RecordedAudit) {
    this.entries.push(input)
  }

  get actions() {
    return this.entries.map((entry) => entry.action)
  }

  asUseCase() {
    return this as unknown as RecordAuditUseCase
  }
}
