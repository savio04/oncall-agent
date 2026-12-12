export interface WorkerOptions {
  /** Repository read by triage; the caller does NOT choose the directory. */
  repoPath: string
  apiKey?: string
  logsMcpUrl?: string
  maxBudgetUsd: number
  timeoutMs: number
  model?: string
  claudeBin?: string
  maxConcurrent?: number
  /** Folder of the fix workspaces; without it, mode "fix" answers 400. */
  workspacesDir?: string
  /** Test command allowed to the agent in fix mode (see fix-policy.ts). */
  testCommand?: string
}
