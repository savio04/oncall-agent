/** Plain-data progress of a publish or rollback; presenters render the prose. */
export type DeployProgress =
  | { kind: "merged"; baseBranch: string; sha: string }
  | { kind: "started"; runId: number }
  | { kind: "in_progress" }
  | { kind: "completed"; conclusion: string | null; url: string }
  | { kind: "timed_out" }

export type OnDeployProgress = (update: DeployProgress) => void | Promise<void>

/** A failure after the point of no return, described as data. */
export interface DeployFailure {
  code: string
  message: string
  details?: Record<string, unknown>
}
