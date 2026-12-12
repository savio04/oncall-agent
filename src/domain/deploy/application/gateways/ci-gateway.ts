export interface RunStatus {
  status: "queued" | "in_progress" | "completed"
  /** Only when completed. */
  conclusion: string | null
  url: string
}

export interface Deploy {
  runId: number
  sha: string
  at: string
  url: string
}

/** Port to the CI/CD of the user's repo (GitHub Actions). Repo/workflow/token are adapter config. */
export abstract class CiGateway {
  /** Merge locked to `headSha`; never bypasses branch protection. */
  abstract mergePullRequest(input: {
    number: number
    headSha: string
  }): Promise<{ sha: string }>
  abstract dispatchWorkflow(ref: string): Promise<{ dispatchedAt: Date }>
  abstract findRun(dispatchedAt: Date): Promise<number | null>
  /** Emits each status change; ends at `completed` or with `{ timedOut: true }`. */
  abstract watchRun(
    runId: number,
  ): AsyncIterable<RunStatus | { timedOut: true }>
  abstract listDeploys(limit: number): Promise<Deploy[]>
  abstract rerun(runId: number): Promise<void>
}
