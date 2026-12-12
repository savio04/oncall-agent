import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { ProposalRepository } from "@/domain/proposal/application/repositories/proposal-repository"
import {
  Proposal,
  ProposalStatus,
} from "@/domain/proposal/enterprise/entities/proposal"
import {
  ProposalRow,
  SqliteProposalMapper,
} from "../mappers/sqlite-proposal-mapper"

@injectable()
export class SqliteProposalRepository implements ProposalRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async create(proposal: Proposal) {
    const row = SqliteProposalMapper.toPersistence(proposal)

    this.database
      .prepare(
        `INSERT INTO proposals (id, branch, clone_dir, diff_hash, summary, tests_result, status, pr_number, base_sha, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.id,
        row.branch,
        row.clone_dir,
        row.diff_hash,
        row.summary,
        row.tests_result,
        row.status,
        row.pr_number,
        row.base_sha,
        row.created_at,
      )
  }

  async findById(id: string) {
    const row = this.database
      .prepare("SELECT * FROM proposals WHERE id = ?")
      .get(id) as unknown as ProposalRow | undefined

    return row ? SqliteProposalMapper.toDomain(row) : null
  }

  async listByStatus(statuses: ProposalStatus[]) {
    if (statuses.length === 0) return []

    const placeholders = statuses.map(() => "?").join(",")
    const rows = this.database
      .prepare(`SELECT * FROM proposals WHERE status IN (${placeholders})`)
      .all(...statuses) as unknown as ProposalRow[]

    return rows.map((row) => SqliteProposalMapper.toDomain(row))
  }

  async transition(
    id: string,
    from: ProposalStatus,
    to: ProposalStatus,
    prNumber?: number,
  ) {
    const result = this.database
      .prepare(
        "UPDATE proposals SET status = ?, pr_number = COALESCE(?, pr_number) WHERE id = ? AND status = ?",
      )
      .run(to, prNumber ?? null, id, from)

    return result.changes === 1
  }
}
