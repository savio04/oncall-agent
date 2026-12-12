export interface OpenedPullRequest {
  number: number
  url: string
  alreadyExisted: boolean
}

/** Port to the git host (GitHub). Repo, base branch and token are adapter config. */
export abstract class PullRequestGateway {
  abstract getBaseSha(): Promise<string>
  abstract pushBranch(directory: string, branch: string): Promise<void>
  abstract openPullRequest(input: {
    head: string
    title: string
    body: string
  }): Promise<OpenedPullRequest>
}
