import { describe, expect, it } from "vitest"
import { deployErrorCodes } from "@/domain/deploy/application/deploy-error-codes"
import { ListDeploysUseCase } from "@/domain/deploy/application/use-cases/list-deploys"
import { FakeCiGateway } from "../../../helpers/fake-ci-gateway"

describe("ListDeploysUseCase", () => {
  it("lists the successful deploys", async () => {
    const ci = new FakeCiGateway()
    ci.deploys = [
      { runId: 41, sha: "1".repeat(40), at: "2026-01-02", url: "u" },
    ]

    const result = await new ListDeploysUseCase(ci, {
      baseBranch: "main",
      workflow: "deploy.yml",
    }).execute()

    expect(result.deploys).toEqual(ci.deploys)
  })

  it("without a workflow it refuses and does not call the gateway", async () => {
    const ci = new FakeCiGateway()

    await expect(
      new ListDeploysUseCase(ci, { baseBranch: "main" }).execute(),
    ).rejects.toMatchObject({ code: deployErrorCodes.workflowNotConfigured })
    expect(ci.calls).toEqual([])
  })
})
