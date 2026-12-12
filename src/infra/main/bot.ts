import "reflect-metadata"
import { container } from "tsyringe"
import { logger } from "@/core/logger"
import { mask } from "@/domain/logs/application/services/mask"
import { CleanupWorkspacesUseCase } from "@/domain/proposal/application/use-cases/cleanup-workspaces"
import { OwnerRepository } from "@/domain/owner/application/repositories/owner-repository"
import { registerBotContainer } from "../container"
import { config, requireConfig } from "../env/env"
import { createBot } from "../telegram/bot"

registerBotContainer()

const { bot, waitForPending } = createBot({
  token: requireConfig(config.TELEGRAM_BOT_TOKEN, "TELEGRAM_BOT_TOKEN"),
  log: (message) => logger.error(message),
})

bot.catch((error) =>
  logger.error(`bot error: ${mask(String(error.error ?? error))}`),
)

// clones of closed proposals: clean up at startup and every hour
const cleanup = async () => {
  try {
    await container.resolve(CleanupWorkspacesUseCase).execute()
  } catch (error) {
    logger.error(`workspace cleanup: ${mask(String(error))}`)
  }
}

void cleanup()
setInterval(() => void cleanup(), 3_600_000).unref()

const shutdown = async () => {
  await bot.stop()
  await waitForPending()
  process.exit(0)
}

process.on("SIGTERM", () => void shutdown())
process.on("SIGINT", () => void shutdown())

// updates piled up while the bot was down are not reprocessed
void bot.start({
  drop_pending_updates: true,
  onStart: async (info) => {
    const owner = await container
      .resolve<OwnerRepository>("OwnerRepository")
      .find()

    logger.info(
      `oncall-agent started as @${info.username} (${owner === null ? "waiting for pairing" : "owner paired"})`,
    )
  },
})
