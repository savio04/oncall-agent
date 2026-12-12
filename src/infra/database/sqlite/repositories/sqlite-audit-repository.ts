import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { AuditRepository } from "@/domain/audit/application/repositories/audit-repository"
import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import { AuditRow, SqliteAuditMapper } from "../mappers/sqlite-audit-mapper"

@injectable()
export class SqliteAuditRepository implements AuditRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async add(entry: AuditEntry) {
    const row = SqliteAuditMapper.toPersistence(entry)

    this.database
      .prepare(
        "INSERT INTO audit (at, action, proposal_id, sha, pr) VALUES (?, ?, ?, ?, ?)",
      )
      .run(row.at, row.action, row.proposal_id, row.sha, row.pr)
  }

  async listRecent(limit: number) {
    const rows = this.database
      .prepare("SELECT * FROM audit ORDER BY rowid_ DESC LIMIT ?")
      .all(limit) as unknown as AuditRow[]

    return rows.map((row) => SqliteAuditMapper.toDomain(row))
  }
}
