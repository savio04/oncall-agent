import { AuditEntry } from "../../enterprise/entities/audit-entry"

export abstract class AuditRepository {
  abstract add(entry: AuditEntry): Promise<void>
  /** Newest first. */
  abstract listRecent(limit: number): Promise<AuditEntry[]>
}
