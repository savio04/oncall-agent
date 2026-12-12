import { inject, injectable } from "tsyringe"
import { AppError } from "@/core/errors/app-error"
import { CiGateway, Deploy } from "../gateways/ci-gateway"
import type { DeployConfig } from "../deploy-config"
import { deployErrorCodes } from "../deploy-error-codes"

interface ListDeploysUseCaseRequest {
  limit?: number
}

/** Last successful deploys, newest first (the rollback candidates). */
@injectable()
export class ListDeploysUseCase {
  constructor(
    @inject("CiGateway") private readonly ciGateway: CiGateway,
    @inject("DeployConfig") private readonly deployConfig: DeployConfig,
  ) {}

  async execute({ limit = 5 }: ListDeploysUseCaseRequest = {}): Promise<{
    deploys: Deploy[]
  }> {
    if (!this.deployConfig.workflow) {
      throw new AppError(
        "No deploy workflow configured; rollback is unavailable",
        deployErrorCodes.workflowNotConfigured,
      )
    }

    return { deploys: await this.ciGateway.listDeploys(limit) }
  }
}
