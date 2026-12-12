import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { AuditRepository } from "@/domain/audit/application/repositories/audit-repository"

export class InMemoryAuditRepository implements AuditRepository {
  items: AuditEntry[] = []

  async add(entry: AuditEntry) {
    this.items.push(entry)
  }

  async listRecent(limit: number) {
    return [...this.items].reverse().slice(0, limit)
  }
}
