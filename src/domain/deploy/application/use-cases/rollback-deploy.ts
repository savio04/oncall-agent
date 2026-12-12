import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { CiGateway } from "../gateways/ci-gateway"
import { deployErrorCodes } from "../deploy-error-codes"
import { DeployFailure, OnDeployProgress } from "../deploy-progress"
import { DeployGuard } from "../services/deploy-guard"
import { followRun, runEndLabel, toFailure } from "../services/follow-run"

const runIdPattern = /^\d{1,15}$/

interface RollbackDeployUseCaseRequest {
  runId: string | number
  /** False/absent on the first tap: only asks for confirmation. */
  confirmed?: boolean
  onProgress?: OnDeployProgress
}

export type RollbackDeployOutcome =
  | { kind: "needs_confirmation"; deploy: { runId: number } }
  | { kind: "busy" }
  | { kind: "completed"; conclusion: string | null; url: string }
  | { kind: "timed_out" }
  | { kind: "failed"; error: DeployFailure }

/** Rollback = rerun a successful deploy run, confirmed in two steps. */
@injectable()
export class RollbackDeployUseCase {
  constructor(
    @inject("CiGateway") private readonly ciGateway: CiGateway,
    @inject(RecordAuditUseCase)
    private readonly recordAudit: RecordAuditUseCase,
    @inject("DeployGuard") private readonly deployGuard: DeployGuard,
  ) {}

  async execute({
    runId: rawRunId,
    confirmed = false,
    onProgress = () => undefined,
  }: RollbackDeployUseCaseRequest): Promise<RollbackDeployOutcome> {
    if (!runIdPattern.test(String(rawRunId))) {
      throw new AppError("Invalid run id", deployErrorCodes.invalidRunId)
    }

    const runId = Number(rawRunId)

    if (!confirmed) {
      return { kind: "needs_confirmation", deploy: { runId } }
    }

    if (!this.deployGuard.tryAcquire()) return { kind: "busy" }

    try {
      try {
        await this.ciGateway.rerun(runId)
      } catch (error) {
        await this.recordAudit.execute({ action: "rollback_failed" })
        throw error
      }

      await this.recordAudit.execute({ action: "rollback_started" })
      await onProgress({ kind: "started", runId })

      try {
        const end = await followRun(this.ciGateway, runId, onProgress)
        await this.recordAudit.execute({
          action: `rollback_${runEndLabel(end)}`,
        })

        return end.timedOut
          ? { kind: "timed_out" }
          : { kind: "completed", conclusion: end.conclusion, url: end.url }
      } catch (error) {
        return { kind: "failed", error: toFailure(error) }
      }
    } finally {
      this.deployGuard.release()
    }
  }
}
