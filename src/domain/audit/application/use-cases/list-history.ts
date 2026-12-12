import { inject, injectable } from "tsyringe"
import { OwnerRepository } from "@/domain/owner/application/repositories/owner-repository"
import { AuditRepository } from "../repositories/audit-repository"

@injectable()
export class ListHistoryUseCase {
  constructor(
    @inject("AuditRepository")
    private readonly auditRepository: AuditRepository,
    @inject("OwnerRepository")
    private readonly ownerRepository: OwnerRepository,
  ) {}

  /** Newest first; `limit` is clamped to 1..50. */
  async execute(input: { limit: number }) {
    const limit = Math.min(Math.max(input.limit, 1), 50)
    const [entries, owner] = await Promise.all([
      this.auditRepository.listRecent(limit),
      this.ownerRepository.find(),
    ])

    return { entries, ownerTelegramId: owner?.telegramId ?? null }
  }
}
