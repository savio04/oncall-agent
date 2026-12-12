import { container } from "tsyringe"

import { SystemClock } from "@/core/clock"
import { ActiveRuns } from "@/domain/agent/application/services/active-runs"
import { config } from "@/infra/env/env"
import { HttpAgentGateway } from "@/infra/worker/http-agent-gateway"

/** Bot-side wiring of the agent module (repositories are registered elsewhere). */
export function registerAgent() {
  if (!container.isRegistered("Clock")) {
    container.registerInstance("Clock", new SystemClock())
  }

  container.registerInstance("BudgetLimits", {
    maxPerRequestUsd: config.MAX_BUDGET_PER_REQUEST_USD,
    maxPerDayUsd: config.MAX_BUDGET_PER_DAY_USD,
  })
  container.registerInstance("WorkerUrl", config.WORKER_URL)

  if (!container.isRegistered("FetchImplementation")) {
    container.registerInstance("FetchImplementation", globalThis.fetch)
  }

  container.registerInstance("ActiveRuns", new ActiveRuns())
  container.register("AgentGateway", { useClass: HttpAgentGateway })
}
