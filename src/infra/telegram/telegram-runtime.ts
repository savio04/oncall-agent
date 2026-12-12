import type { Context } from "grammy"
import { mask } from "@/domain/logs/application/services/mask"
import { SessionKey, threadOptions } from "./telegram-context"

export interface TelegramRuntimeOptions {
  typingIntervalMs?: number
  log?: (message: string) => void
}

/**
 * Shared by the controllers: detached tasks (Telegram updates are read in
 * sequence, so long runs go loose to keep /cancelar from queuing behind them)
 * and the "typing" indicator.
 */
export class TelegramRuntime {
  private readonly pending = new Set<Promise<void>>()
  private readonly typingIntervalMs: number
  readonly log: (message: string) => void

  constructor(options: TelegramRuntimeOptions = {}) {
    this.typingIntervalMs = options.typingIntervalMs ?? 4000
    this.log = options.log ?? ((message) => console.error(message))
  }

  /** Runs the task without blocking the update queue; failures go to the log, masked. */
  detach(task: Promise<void>) {
    const tracked: Promise<void> = task
      .catch((error: unknown) =>
        this.log(`error replying: ${mask(String(error))}`),
      )
      .finally(() => this.pending.delete(tracked))

    this.pending.add(tracked)
  }

  /** Waits for in-flight tasks to finish (tests and shutdown). */
  async waitForPending() {
    while (this.pending.size > 0) await Promise.all([...this.pending])
  }

  /** Keeps the "typing" indicator alive while `work` runs. */
  async withTyping<T>(
    context: Context,
    key: SessionKey,
    work: () => Promise<T>,
  ): Promise<T> {
    const options = threadOptions(key.threadId)
    const typing = () =>
      void context.api
        .sendChatAction(key.chatId, "typing", options)
        .catch(() => {})

    typing()
    const timer = setInterval(typing, this.typingIntervalMs)

    try {
      return await work()
    } finally {
      clearInterval(timer)
    }
  }
}
