import { Bot } from "grammy"
import { authorizeSender } from "./middlewares/authorize-sender"
import { dedupUpdates } from "./middlewares/dedup-updates"
import { retryTransformer } from "./middlewares/retry-transformer"
import { registerRoutes } from "./routes"
import {
  TelegramRuntime,
  type TelegramRuntimeOptions,
} from "./telegram-runtime"

export interface CreateBotOptions extends TelegramRuntimeOptions {
  token: string
  /** Skips the getMe call on start (useful in tests). */
  botInfo?: ConstructorParameters<typeof Bot>[1] extends infer O
    ? O extends { botInfo?: infer B }
      ? B
      : never
    : never
}

export function createBot(options: CreateBotOptions) {
  const bot = new Bot(
    options.token,
    options.botInfo ? { botInfo: options.botInfo } : {},
  )
  const runtime = new TelegramRuntime(options)

  // retry with backoff on Telegram calls (never repeating ambiguous sends) and drop repeated updates
  bot.api.config.use(retryTransformer())
  bot.use(dedupUpdates())
  bot.use(authorizeSender())

  registerRoutes(bot, runtime)

  return {
    bot,
    /** Waits for in-flight replies (tests and shutdown). */
    waitForPending: () => runtime.waitForPending(),
  }
}
