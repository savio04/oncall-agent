import { AppError } from "@/core/errors/app-error"
import {
  CiGateway,
  Deploy,
  RunStatus,
} from "@/domain/deploy/application/gateways/ci-gateway"

/** Scriptable CI gateway that records its calls. */
export class FakeCiGateway implements CiGateway {
  calls: string[] = []
  mergeInputs: { number: number; headSha: string }[] = []
  dispatchedRefs: string[] = []
  mergedSha = "d".repeat(40)
  runId: number | null = 55
  statuses: (RunStatus | { timedOut: true })[] = [
    { status: "queued", conclusion: null, url: "u" },
    { status: "in_progress", conclusion: null, url: "u" },
    { status: "completed", conclusion: "success", url: "u" },
  ]
  deploys: Deploy[] = []
  failures: Partial<Record<string, Error>> = {}

  private fail(method: string) {
    const error = this.failures[method]
    if (error) throw error
  }

  async mergePullRequest(input: { number: number; headSha: string }) {
    this.calls.push("merge")
    this.mergeInputs.push(input)
    this.fail("merge")
    return { sha: this.mergedSha }
  }

  async dispatchWorkflow(ref: string) {
    this.calls.push("dispatch")
    this.dispatchedRefs.push(ref)
    this.fail("dispatch")
    return { dispatchedAt: new Date("2026-01-01T00:00:00Z") }
  }

  async findRun(_dispatchedAt: Date) {
    this.calls.push("findRun")
    this.fail("findRun")
    return this.runId
  }

  async *watchRun(_runId: number) {
    this.calls.push("watch")
    this.fail("watch")
    for (const status of this.statuses) yield status
  }

  async listDeploys(_limit: number) {
    this.calls.push("list")
    this.fail("list")
    return this.deploys
  }

  async rerun(runId: number) {
    this.calls.push(`rerun:${runId}`)
    this.fail("rerun")
  }
}

export const ciError = (code: string) => new AppError(`failure ${code}`, code)
