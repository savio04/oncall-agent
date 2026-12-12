import { Octokit } from "@octokit/rest"
import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import {
  OpenedPullRequest,
  PullRequestGateway,
} from "@/domain/proposal/application/gateways/pull-request-gateway"
import { proposalErrorCodes } from "@/domain/proposal/application/proposal-error-codes"
import { runGit } from "../git/run-git"
import type { GithubConfig } from "./github-config"

const validRepository = /^[\w.-]+\/[\w.-]+$/
// Only the bot's own branches; no "..", "+", spaces or leading "-".
const validBranch = /^oncall\/[\w.-]+(\/[\w.-]+)*$/
const maxTitle = 200
const maxBody = 20_000

/** Replaces the token (and its base64 form, which is what goes in the header) with "***". */
function mask(text: string, token?: string): string {
  if (!token) return text
  const base64 = Buffer.from(`x-access-token:${token}`).toString("base64")

  return text.split(base64).join("***").split(token).join("***")
}

const statusCodes: Record<number, { code: string; message: string }> = {
  401: {
    code: proposalErrorCodes.githubUnauthorized,
    message: "GitHub rejected the token (401): invalid or expired token.",
  },
  403: {
    code: proposalErrorCodes.githubForbidden,
    message:
      "GitHub denied the operation (403): the token lacks permission or the rate limit was hit.",
  },
  404: {
    code: proposalErrorCodes.githubNotFound,
    message:
      "GitHub could not find the repository (404): check the name or the token's access.",
  },
  422: {
    code: proposalErrorCodes.githubUnprocessable,
    message:
      "GitHub rejected the request (422): check the branch exists on the remote, differs from the base, and the PR does not already exist.",
  },
}

@injectable()
export class OctokitPullRequestGateway implements PullRequestGateway {
  constructor(@inject("GithubConfig") private readonly config: GithubConfig) {}

  private octokit() {
    return new Octokit({
      auth: this.config.token,
      baseUrl: this.config.baseUrl,
    })
  }

  private parseRepository(): [string, string] {
    if (!validRepository.test(this.config.repo)) {
      throw new AppError(
        `Invalid repository: "${this.config.repo}". Use owner/name.`,
        proposalErrorCodes.invalidRepository,
        { repository: this.config.repo },
      )
    }

    return this.config.repo.split("/") as [string, string]
  }

  private translate(error: unknown): AppError {
    const status = (error as { status?: number }).status
    const known = status ? statusCodes[status] : undefined
    if (known) {
      return new AppError(known.message, known.code, { status })
    }

    return new AppError(
      mask(
        `GitHub request failed: ${(error as Error).message}`,
        this.config.token,
      ),
      proposalErrorCodes.githubRequestFailed,
      { status },
    )
  }

  /** Current sha of the base branch on GitHub. */
  async getBaseSha(): Promise<string> {
    const [owner, repo] = this.parseRepository()
    try {
      const { data } = await this.octokit().rest.repos.getBranch({
        owner,
        repo,
        branch: this.config.baseBranch,
      })

      return data.commit.sha
    } catch (error) {
      throw this.translate(error)
    }
  }

  /** Push of the branch (no force). The token exists only in the child process env: not in argv, not in .git/config. */
  async pushBranch(directory: string, branch: string): Promise<void> {
    if (
      !validBranch.test(branch) ||
      branch.includes("..") ||
      branch.endsWith("/") ||
      branch.endsWith(".lock")
    ) {
      throw new AppError(
        `Refused: branch "${branch}" does not follow the oncall/... pattern.`,
        proposalErrorCodes.invalidBranch,
        { branch },
      )
    }
    // pushes straight to the configured repository's https URL, not relying on the clone's "origin"
    // (which may be SSH) to decide where the token goes
    const remote =
      this.config.remote ?? `https://github.com/${this.config.repo}.git`
    if (remote.startsWith("-")) {
      throw new AppError(
        "Refused: invalid remote.",
        proposalErrorCodes.invalidRemote,
      )
    }

    const env: Record<string, string> = {}
    const { token } = this.config
    if (token) {
      const basic = Buffer.from(`x-access-token:${token}`).toString("base64")
      env.GIT_CONFIG_COUNT = "1"
      env.GIT_CONFIG_KEY_0 = "http.extraHeader"
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`
    }
    try {
      await runGit(
        directory,
        ["push", "--", remote, `refs/heads/${branch}:refs/heads/${branch}`],
        env,
      )
    } catch (error) {
      // Only git's stderr, masked; execFile's default message carries the whole command.
      const stderr =
        (error as { stderr?: string }).stderr ?? (error as Error).message
      const masked = mask(String(stderr), token).trim()
      throw new AppError(
        `Git push failed: ${masked}`,
        proposalErrorCodes.gitPushFailed,
        { stderr: masked },
      )
    }
  }

  /** Opens the PR; if one is already open for the same head, returns it (idempotent). */
  async openPullRequest(input: {
    head: string
    title: string
    body: string
  }): Promise<OpenedPullRequest> {
    const [owner, repo] = this.parseRepository()
    const octokit = this.octokit()

    try {
      const open = await octokit.rest.pulls.list({
        owner,
        repo,
        head: `${owner}:${input.head}`,
        state: "open",
      })
      const existing = open.data[0]
      if (existing) {
        return {
          number: existing.number,
          url: existing.html_url,
          alreadyExisted: true,
        }
      }

      const { data } = await octokit.rest.pulls.create({
        owner,
        repo,
        head: input.head,
        base: this.config.baseBranch,
        title: input.title.slice(0, maxTitle),
        body: input.body.slice(0, maxBody),
      })

      return { number: data.number, url: data.html_url, alreadyExisted: false }
    } catch (error) {
      throw this.translate(error)
    }
  }
}
