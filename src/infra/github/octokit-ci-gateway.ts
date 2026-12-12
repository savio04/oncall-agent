import { Octokit } from "@octokit/rest"
import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import {
  CiGateway,
  Deploy,
  RunStatus,
} from "@/domain/deploy/application/gateways/ci-gateway"
import type { GithubConfig } from "./github-config"

const validRepository = /^[\w.-]+\/[\w.-]+$/
const validRef = /^[\w./-]+$/
const validWorkflow = /^([\w.-]+\.ya?ml|\d+)$/
const defaultFindPollMs = 3000
const defaultWatchPollMs = 5000
const defaultRunTimeoutMs = 15 * 60_000
const defaultFindTimeoutMs = 60_000

interface Translation {
  code: string
  message: string
}

type TranslationsByStatus = Record<number, Translation>

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** GitHub Actions adapter of the CI port (merge, dispatch, runs, rerun). */
@injectable()
export class OctokitCiGateway implements CiGateway {
  constructor(@inject("GithubConfig") private readonly config: GithubConfig) {}

  async mergePullRequest({
    number,
    headSha,
  }: {
    number: number
    headSha: string
  }) {
    if (!Number.isInteger(number) || number <= 0) {
      throw new AppError(
        "Invalid pull request number",
        deployErrorCodes.invalidPullRequestNumber,
      )
    }

    if (!/^[0-9a-f]{40}$/.test(headSha)) {
      throw new AppError("Invalid headSha", deployErrorCodes.invalidHeadSha)
    }

    const { owner, repo, api } = this.client()
    const link = `https://github.com/${this.config.repo}/pull/${number}`

    try {
      const { data } = await api.pulls.merge({
        owner,
        repo,
        pull_number: number,
        sha: headSha,
        merge_method: "squash",
      })

      if (!data.merged) throw new Error(data.message)

      return { sha: data.sha }
    } catch (error) {
      throw this.translate(
        error,
        "merge",
        {
          401: this.tokenRejected(),
          403: {
            code: deployErrorCodes.mergeForbidden,
            message:
              "GitHub denied the merge: the token lacks merge permission",
          },
          404: {
            code: deployErrorCodes.pullRequestNotFound,
            message: "GitHub could not find the pull request or repository",
          },
          405: {
            code: deployErrorCodes.mergeNotAllowed,
            message:
              "GitHub refused the merge (pending checks, required review or conflict)",
          },
          409: {
            code: deployErrorCodes.mergeShaMismatch,
            message:
              "The pull request received another commit after approval; merge refused",
          },
          422: {
            code: deployErrorCodes.mergeRejected,
            message: "GitHub rejected the merge",
          },
        },
        { link },
      )
    }
  }

  async dispatchWorkflow(ref: string) {
    const workflow = this.requireWorkflow()

    if (!validRef.test(ref) || ref.includes("..")) {
      throw new AppError("Invalid ref", deployErrorCodes.invalidRef, { ref })
    }

    const { owner, repo, api } = this.client()
    // Slack for clock skew with GitHub.
    const dispatchedAt = new Date(Date.now() - 2000)

    try {
      await api.actions.createWorkflowDispatch({
        owner,
        repo,
        workflow_id: workflow,
        ref,
      })
    } catch (error) {
      throw this.translate(
        error,
        "dispatch",
        {
          401: this.tokenRejected(),
          403: {
            code: deployErrorCodes.dispatchForbidden,
            message:
              "GitHub denied the dispatch: the token needs Actions: write",
          },
          404: {
            code: deployErrorCodes.workflowNotFound,
            message:
              "Workflow or repository not found; the workflow must exist on the branch and accept workflow_dispatch",
          },
          422: {
            code: deployErrorCodes.dispatchRejected,
            message:
              "GitHub rejected the dispatch: the workflow does not accept workflow_dispatch or the ref does not exist",
          },
        },
        { workflow, ref },
      )
    }

    return { dispatchedAt }
  }

  /** The dispatch returns no run id: find the oldest run created since it. */
  async findRun(dispatchedAt: Date) {
    const workflow = this.requireWorkflow()
    const { owner, repo, api } = this.client()
    const interval = this.config.pollIntervalMs
    const deadline =
      Date.now() + (interval ? 20 * interval : defaultFindTimeoutMs)

    for (;;) {
      try {
        const { data } = await api.actions.listWorkflowRuns({
          owner,
          repo,
          workflow_id: workflow,
          branch: this.config.baseBranch,
          event: "workflow_dispatch",
          per_page: 10,
        })
        const found = data.workflow_runs
          .filter(
            (run) =>
              new Date(run.created_at).getTime() >= dispatchedAt.getTime(),
          )
          .sort((a, b) => a.created_at.localeCompare(b.created_at))

        if (found[0]) return found[0].id
      } catch (error) {
        throw this.translate(
          error,
          "find",
          { 404: this.workflowNotFound() },
          { workflow },
        )
      }

      if (Date.now() >= deadline) return null

      await wait(interval ?? defaultFindPollMs)
    }
  }

  async *watchRun(
    runId: number,
  ): AsyncGenerator<RunStatus | { timedOut: true }> {
    this.assertRunId(runId)

    const { owner, repo, api } = this.client()
    const deadline =
      Date.now() + (this.config.runTimeoutMs ?? defaultRunTimeoutMs)
    let last = ""

    for (;;) {
      let current: RunStatus

      try {
        const { data } = await api.actions.getWorkflowRun({
          owner,
          repo,
          run_id: runId,
        })
        const status =
          data.status === "completed"
            ? "completed"
            : data.status === "in_progress"
              ? "in_progress"
              : "queued"
        current = {
          status,
          conclusion: data.conclusion ?? null,
          url: data.html_url,
        }
      } catch (error) {
        throw this.translate(
          error,
          "watch",
          { 404: this.runNotFound() },
          { runId },
        )
      }

      if (current.status !== last) {
        last = current.status
        yield current
      }

      if (current.status === "completed") return

      if (Date.now() >= deadline) {
        yield { timedOut: true }
        return
      }

      await wait(this.config.pollIntervalMs ?? defaultWatchPollMs)
    }
  }

  async listDeploys(limit: number): Promise<Deploy[]> {
    const workflow = this.requireWorkflow()
    const { owner, repo, api } = this.client()

    try {
      const { data } = await api.actions.listWorkflowRuns({
        owner,
        repo,
        workflow_id: workflow,
        status: "success",
        per_page: Math.min(Math.max(limit, 1), 20),
      })

      return data.workflow_runs.map((run) => ({
        runId: run.id,
        sha: run.head_sha,
        at: run.created_at,
        url: run.html_url,
      }))
    } catch (error) {
      throw this.translate(
        error,
        "list",
        {
          404: this.workflowNotFound(),
          403: {
            code: deployErrorCodes.deploysReadForbidden,
            message:
              "GitHub denied reading deploys: the token needs Actions: read",
          },
        },
        { workflow },
      )
    }
  }

  /** GitHub only allows rerunning runs up to 30 days old. */
  async rerun(runId: number) {
    this.assertRunId(runId)

    const { owner, repo, api } = this.client()

    try {
      await api.actions.reRunWorkflow({ owner, repo, run_id: runId })
    } catch (error) {
      throw this.translate(
        error,
        "rerun",
        {
          403: {
            code: deployErrorCodes.rerunForbidden,
            message:
              "GitHub denied the rollback: the token needs Actions: write, or the run is too old to rerun",
          },
          404: this.runNotFound(),
        },
        { runId },
      )
    }
  }

  private client() {
    if (!validRepository.test(this.config.repo)) {
      throw new AppError(
        "Invalid repository; use owner/name",
        deployErrorCodes.invalidRepository,
        { repo: this.config.repo },
      )
    }

    const [owner, repo] = this.config.repo.split("/") as [string, string]
    const api = new Octokit({
      auth: this.config.token,
      baseUrl: this.config.baseUrl,
    }).rest

    return { owner, repo, api }
  }

  private requireWorkflow() {
    const workflow = this.config.workflow

    if (!workflow) {
      throw new AppError(
        "No deploy workflow configured",
        deployErrorCodes.workflowNotConfigured,
      )
    }

    if (!validWorkflow.test(workflow)) {
      throw new AppError("Invalid workflow", deployErrorCodes.invalidWorkflow, {
        workflow,
      })
    }

    return workflow
  }

  private assertRunId(runId: number) {
    if (!Number.isInteger(runId) || runId <= 0) {
      throw new AppError("Invalid run id", deployErrorCodes.invalidRunId)
    }
  }

  private tokenRejected(): Translation {
    return {
      code: deployErrorCodes.tokenRejected,
      message: "GitHub rejected the token: invalid or expired",
    }
  }

  private workflowNotFound(): Translation {
    return {
      code: deployErrorCodes.workflowNotFound,
      message: "Workflow or repository not found",
    }
  }

  private runNotFound(): Translation {
    return { code: deployErrorCodes.runNotFound, message: "Run not found" }
  }

  /** Masks the token in every message and detail. */
  private mask(text: string) {
    return this.config.token ? text.split(this.config.token).join("***") : text
  }

  private translate(
    error: unknown,
    operation: string,
    byStatus: TranslationsByStatus,
    details: Record<string, unknown> = {},
  ) {
    const status = (error as { status?: number }).status
    const known = status ? byStatus[status] : undefined

    if (known) {
      return new AppError(this.mask(known.message), known.code, {
        ...details,
        operation,
        status,
      })
    }

    const reason = this.mask(
      error instanceof Error ? error.message : String(error),
    )

    return new AppError(
      `Failed to talk to GitHub: ${reason}`,
      deployErrorCodes.requestFailed,
      { ...details, operation, status, reason },
    )
  }
}
