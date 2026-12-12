import "reflect-metadata"
import { logger } from "@/core/logger"
import { registerLogs } from "@/infra/container/register-logs"
import { config } from "@/infra/env/env"
import { createLogsServer } from "@/infra/logs/mcp-server"

registerLogs()

createLogsServer().listen(config.LOGS_MCP_PORT, "0.0.0.0", () =>
  logger.info(`logs-mcp listening on port ${config.LOGS_MCP_PORT}`),
)
