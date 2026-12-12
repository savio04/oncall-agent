import { container } from "tsyringe"
import { config } from "../env/env"
import { GitWorkspaceManager } from "../git/git-workspace-manager"
import { OctokitPullRequestGateway } from "../github/octokit-pull-request-gateway"
import type { GithubConfig } from "../github/github-config"

/** Publishing (push + PR) needs both the token and the repository. */
export const isPublishingEnabled = () =>
  Boolean(config.GITHUB_TOKEN && config.GITHUB_REPO)

export function registerProposal() {
  container.register("WorkspacesDir", { useValue: config.WORKSPACES_DIR })
  container.register("RepoPath", { useValue: config.REPO_PATH ?? "" })
  container.registerSingleton("WorkspaceManager", GitWorkspaceManager)

  if (isPublishingEnabled()) {
    const githubConfig: GithubConfig = {
      repo: config.GITHUB_REPO!,
      token: config.GITHUB_TOKEN!,
      baseBranch: config.GITHUB_BASE_BRANCH,
      workflow: config.DEPLOY_WORKFLOW,
    }
    container.register("GithubConfig", { useValue: githubConfig })
    container.registerSingleton("PullRequestGateway", OctokitPullRequestGateway)
  }
}
