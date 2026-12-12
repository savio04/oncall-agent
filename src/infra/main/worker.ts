import "reflect-metadata"

import { logger } from "@/core/logger"
import { config, requireConfig } from "@/infra/env/env"
import { createLlmProvider } from "@/infra/worker/providers/create-llm-provider"
import { createWorkerServer } from "@/infra/worker/server"

const provider = requireConfig(
  config.LLM_PROVIDER,
  "LLM_PROVIDER (openai or anthropic)",
)
const apiKey = requireConfig(config.LLM_API_KEY, "LLM_API_KEY")
const model = requireConfig(config.LLM_MODEL, "LLM_MODEL")
const inputPerMtokUsd = requireConfig(
  config.LLM_INPUT_PRICE_PER_MTOK_USD,
  "LLM_INPUT_PRICE_PER_MTOK_USD",
)
const outputPerMtokUsd = requireConfig(
  config.LLM_OUTPUT_PRICE_PER_MTOK_USD,
  "LLM_OUTPUT_PRICE_PER_MTOK_USD",
)

const server = createWorkerServer({
  repoPath: requireConfig(config.REPO_PATH, "REPO_PATH"),
  provider: createLlmProvider(provider, {
    apiKey,
    model,
    ...(config.LLM_BASE_URL ? { baseUrl: config.LLM_BASE_URL } : {}),
  }),
  prices: { inputPerMtokUsd, outputPerMtokUsd },
  dataDir: config.WORKER_DATA_DIR,
  workspacesDir: config.WORKSPACES_DIR,
  ...(config.TEST_COMMAND ? { testCommand: config.TEST_COMMAND } : {}),
  logsMcpUrl: config.LOGS_MCP_URL,
  maxBudgetUsd: config.MAX_BUDGET_PER_REQUEST_USD,
  timeoutMs: config.REQUEST_TIMEOUT_MS,
})

server.listen(config.WORKER_PORT, config.BIND_HOST, () =>
  logger.info(`worker listening on ${config.BIND_HOST}:${config.WORKER_PORT}`),
)
