import { AppError } from "@/core/errors/app-error"
import {
  OpenedPullRequest,
  PullRequestGateway,
} from "@/domain/proposal/application/gateways/pull-request-gateway"

export class FakePullRequestGateway implements PullRequestGateway {
  baseSha = "b".repeat(40)
  failOpen = false
  pushed: string[] = []
  opened: { head: string; title: string; body: string }[] = []

  async getBaseSha() {
    return this.baseSha
  }

  async pushBranch(_directory: string, branch: string) {
    this.pushed.push(branch)
  }

  async openPullRequest(input: {
    head: string
    title: string
    body: string
  }): Promise<OpenedPullRequest> {
    if (this.failOpen)
      throw new AppError("GitHub down", "GITHUB_REQUEST_FAILED")
    this.opened.push(input)

    return {
      number: 9,
      url: "https://github.com/owner/name/pull/9",
      alreadyExisted: false,
    }
  }
}
