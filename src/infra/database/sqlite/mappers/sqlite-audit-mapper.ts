import { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"

export interface AuditRow {
  rowid_: number
  at: string
  action: string
  proposal_id: string | null
  sha: string | null
  pr: number | null
}

export class SqliteAuditMapper {
  static toDomain(row: AuditRow) {
    return AuditEntry.create(
      {
        at: new Date(row.at),
        action: row.action,
        proposalId: row.proposal_id,
        sha: row.sha,
        pr: row.pr,
      },
      String(row.rowid_),
    )
  }

  static toPersistence(entry: AuditEntry): Omit<AuditRow, "rowid_"> {
    return {
      at: entry.at.toISOString(),
      action: entry.action,
      proposal_id: entry.proposalId,
      sha: entry.sha,
      pr: entry.pr,
    }
  }
}
