export interface GithubConfig {
  repo: string
  token: string
  baseBranch: string
  workflow?: string
  baseUrl?: string
  remote?: string
  pollIntervalMs?: number
  runTimeoutMs?: number
}
