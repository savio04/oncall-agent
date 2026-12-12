import { beforeEach, describe, expect, it } from "vitest"
import { Clock } from "@/core/clock"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import { DeployProgress } from "@/domain/deploy/application/deploy-progress"
import { DeployGuard } from "@/domain/deploy/application/services/deploy-guard"
import { RollbackDeployUseCase } from "@/domain/deploy/application/use-cases/rollback-deploy"
import { RecordAuditUseCase } from "@/domain/audit/application/use-cases/record-audit"
import { InMemoryAuditRepository } from "../../../repositories/in-memory-audit-repository"
import { ciError, FakeCiGateway } from "../../../helpers/fake-ci-gateway"

class FixedClock implements Clock {
  now() {
    return new Date("2026-01-01T00:00:00Z")
  }
}

let audit: InMemoryAuditRepository
let ci: FakeCiGateway
let guard: DeployGuard
let useCase: RollbackDeployUseCase
let progress: DeployProgress[]

const onProgress = (update: DeployProgress) => {
  progress.push(update)
}
const actions = () => audit.items.map((entry) => entry.action)

beforeEach(() => {
  audit = new InMemoryAuditRepository()
  ci = new FakeCiGateway()
  guard = new DeployGuard()
  progress = []
  useCase = new RollbackDeployUseCase(
    ci,
    new RecordAuditUseCase(audit, new FixedClock()),
    guard,
  )
})

describe("RollbackDeployUseCase", () => {
  it("asks for confirmation first and does not rerun anything", async () => {
    const outcome = await useCase.execute({ runId: "41" })

    expect(outcome).toEqual({
      kind: "needs_confirmation",
      deploy: { runId: 41 },
    })
    expect(ci.calls).toEqual([])
  })

  it("after confirmation reruns the run and watches it", async () => {
    const outcome = await useCase.execute({
      runId: 41,
      confirmed: true,
      onProgress,
    })

    expect(ci.calls[0]).toBe("rerun:41")
    expect(outcome).toMatchObject({ kind: "completed", conclusion: "success" })
    expect(progress.map((update) => update.kind)).toEqual([
      "started",
      "in_progress",
      "completed",
    ])
    expect(actions()).toEqual(["rollback_started", "rollback_success"])
  })

  it("a rerun error is audited, rethrown and releases the guard", async () => {
    ci.failures.rerun = ciError(deployErrorCodes.rerunForbidden)

    await expect(
      useCase.execute({ runId: 41, confirmed: true }),
    ).rejects.toMatchObject({ code: deployErrorCodes.rerunForbidden })
    expect(actions()).toEqual(["rollback_failed"])
    expect(guard.tryAcquire()).toBe(true)
  })

  it("a watch error after the start is returned as a failure", async () => {
    ci.failures.watch = ciError(deployErrorCodes.runNotFound)

    const outcome = await useCase.execute({ runId: 41, confirmed: true })

    expect(outcome).toMatchObject({
      kind: "failed",
      error: { code: deployErrorCodes.runNotFound },
    })
  })

  it("reports a watch timeout", async () => {
    ci.statuses = [{ timedOut: true }]

    expect(await useCase.execute({ runId: 41, confirmed: true })).toEqual({
      kind: "timed_out",
    })
    expect(actions()).toContain("rollback_timed_out")
  })

  it("is busy while another deploy runs", async () => {
    guard.tryAcquire()

    expect(await useCase.execute({ runId: 41, confirmed: true })).toEqual({
      kind: "busy",
    })
    expect(ci.calls).toEqual([])
  })

  it.each(["12abc", "", "1234567890123456", "-1"])(
    "rejects the invalid run id %j",
    async (runId) => {
      await expect(
        useCase.execute({ runId, confirmed: true }),
      ).rejects.toMatchObject({ code: deployErrorCodes.invalidRunId })
      expect(ci.calls).toEqual([])
    },
  )
})
