import { container } from "tsyringe"
import { describe, expect, it } from "vitest"
import { GitWorkspaceManager } from "@/infra/git/git-workspace-manager"
import { OctokitPullRequestGateway } from "@/infra/github/octokit-pull-request-gateway"
import {
  isPublishingEnabled,
  registerProposal,
} from "@/infra/container/register-proposal"

describe("registerProposal", () => {
  it("registers the workspace manager and the pull request gateway only when publishing is configured", () => {
    registerProposal()
    expect(container.resolve("WorkspaceManager")).toBeInstanceOf(
      GitWorkspaceManager,
    )
    expect(container.isRegistered("PullRequestGateway")).toBe(
      isPublishingEnabled(),
    )
    expect(container.isRegistered("GithubConfig")).toBe(isPublishingEnabled())
    if (isPublishingEnabled()) {
      expect(container.resolve("PullRequestGateway")).toBeInstanceOf(
        OctokitPullRequestGateway,
      )
    }
  })
})
