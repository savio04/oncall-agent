import { container } from "tsyringe"
import { DeployConfig } from "@/domain/deploy/application/deploy-config"
import { DeployGuard } from "@/domain/deploy/application/services/deploy-guard"
import { config } from "@/infra/env/env"
import { GithubConfig } from "@/infra/github/github-config"
import { OctokitCiGateway } from "@/infra/github/octokit-ci-gateway"

/** Registers the deploy module. Needs "GithubConfig" registered first for the CI gateway. */
export function registerDeploy() {
  const github = container.isRegistered("GithubConfig")
    ? container.resolve<GithubConfig>("GithubConfig")
    : undefined

  const deployConfig: DeployConfig = github
    ? { baseBranch: github.baseBranch, workflow: github.workflow }
    : {
        baseBranch: config.GITHUB_BASE_BRANCH,
        workflow: config.DEPLOY_WORKFLOW,
      }

  container.registerInstance("DeployConfig", deployConfig)
  container.registerInstance("DeployGuard", new DeployGuard())

  if (github) {
    container.register("CiGateway", { useClass: OctokitCiGateway })
  }
}
