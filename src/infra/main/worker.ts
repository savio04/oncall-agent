import "reflect-metadata"

import { logger } from "@/core/logger"
import { config, requireConfig } from "@/infra/env/env"
import { createWorkerServer } from "@/infra/worker/server"

const server = createWorkerServer({
  repoPath: requireConfig(config.REPO_PATH, "REPO_PATH"),
  apiKey: requireConfig(config.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY"),
  workspacesDir: config.WORKSPACES_DIR,
  ...(config.TEST_COMMAND ? { testCommand: config.TEST_COMMAND } : {}),
  logsMcpUrl: config.LOGS_MCP_URL,
  maxBudgetUsd: config.MAX_BUDGET_PER_REQUEST_USD,
  timeoutMs: config.REQUEST_TIMEOUT_MS,
  ...(config.CLAUDE_MODEL ? { model: config.CLAUDE_MODEL } : {}),
})

server.listen(config.WORKER_PORT, "0.0.0.0", () =>
  logger.info(`worker listening on port ${config.WORKER_PORT}`),
)
