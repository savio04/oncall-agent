import {
  Proposal,
  ProposalStatus,
  TestsResult,
} from "@/domain/proposal/enterprise/entities/proposal"

export interface ProposalRow {
  id: string
  branch: string
  clone_dir: string
  diff_hash: string
  summary: string
  tests_result: TestsResult
  status: ProposalStatus
  pr_number: number | null
  base_sha: string
  created_at: string
}

export class SqliteProposalMapper {
  static toDomain(row: ProposalRow) {
    return Proposal.create(
      {
        branch: row.branch,
        workspaceDir: row.clone_dir,
        diffHash: row.diff_hash,
        summary: row.summary,
        testsResult: row.tests_result,
        status: row.status,
        prNumber: row.pr_number ?? null,
        baseSha: row.base_sha,
        createdAt: new Date(row.created_at),
      },
      row.id,
    )
  }

  static toPersistence(proposal: Proposal): ProposalRow {
    return {
      id: proposal.id,
      branch: proposal.branch,
      clone_dir: proposal.workspaceDir,
      diff_hash: proposal.diffHash,
      summary: proposal.summary,
      tests_result: proposal.testsResult,
      status: proposal.status,
      pr_number: proposal.prNumber,
      base_sha: proposal.baseSha,
      created_at: proposal.createdAt.toISOString(),
    }
  }
}
