import { AppError } from "@/core/errors/app-error"
import { CiGateway } from "../gateways/ci-gateway"
import { deployErrorCodes } from "../deploy-error-codes"
import { DeployFailure, OnDeployProgress } from "../deploy-progress"

export type RunEnd =
  | { timedOut: true }
  | { timedOut: false; conclusion: string | null; url: string }

/** Watches a run, reporting progress, until it completes or times out. */
export async function followRun(
  ciGateway: CiGateway,
  runId: number,
  onProgress: OnDeployProgress,
): Promise<RunEnd> {
  for await (const status of ciGateway.watchRun(runId)) {
    if ("timedOut" in status) {
      await onProgress({ kind: "timed_out" })
      return { timedOut: true }
    }

    if (status.status === "in_progress") {
      await onProgress({ kind: "in_progress" })
    }

    if (status.status === "completed") {
      await onProgress({
        kind: "completed",
        conclusion: status.conclusion,
        url: status.url,
      })
      return {
        timedOut: false,
        conclusion: status.conclusion,
        url: status.url,
      }
    }
  }

  return { timedOut: false, conclusion: null, url: "" }
}

/** Audit suffix of a run end: the conclusion, "timed_out" or "desconhecido". */
export function runEndLabel(end: RunEnd) {
  if (end.timedOut) return "timed_out"
  return end.conclusion ?? "desconhecido"
}

export function toFailure(error: unknown): DeployFailure {
  if (error instanceof AppError) {
    return {
      code: error.code,
      message: error.message,
      details: error.details,
    }
  }

  return {
    code: deployErrorCodes.unknown,
    message: error instanceof Error ? error.message : String(error),
  }
}
