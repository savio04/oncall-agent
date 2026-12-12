import { inject, injectable } from "tsyringe"
import { Clock } from "@/core/clock"
import { AuditEntry } from "../../enterprise/entities/audit-entry"
import { AuditRepository } from "../repositories/audit-repository"

@injectable()
export class RecordAuditUseCase {
  constructor(
    @inject("AuditRepository")
    private readonly auditRepository: AuditRepository,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  async execute(input: {
    action: string
    proposalId?: string
    sha?: string
    pr?: number
  }) {
    await this.auditRepository.add(
      AuditEntry.create({
        at: this.clock.now(),
        action: input.action,
        proposalId: input.proposalId ?? null,
        sha: input.sha ?? null,
        pr: input.pr ?? null,
      }),
    )
  }
}
