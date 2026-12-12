import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { AppError } from "@/core/errors/app-error"
import { PublishPullRequestUseCase } from "@/domain/deploy/application/use-cases/publish-pull-request"
import { DeployPresenter } from "../presenters/deploy-presenter"
import { ErrorPresenter } from "../presenters/error-presenter"
import { threadOptions } from "../telegram-context"
import type { TelegramRuntime } from "../telegram-runtime"

const buttonPattern = /^p:([0-9a-f]{12}):([0-9a-f]{16})$/

export class PublishPullRequestController extends BaseController {
  constructor(private readonly runtime: TelegramRuntime) {
    super()
  }

  /** Publish button: merge + (optional) deploy followed to the end. Detached: it takes a while. */
  async handle(context: Context) {
    const message = context.callbackQuery?.message
    const data = context.callbackQuery?.data

    if (!message || !data) return

    const chatId = message.chat.id
    const options = threadOptions(
      message.is_topic_message ? (message.message_thread_id ?? 0) : 0,
    )
    const notify = async (text: string | null) => {
      if (text) await context.api.sendMessage(chatId, text, options)
    }

    await context
      .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
      .catch(() => {})

    const match = buttonPattern.exec(data)

    if (!match) {
      await notify(DeployPresenter.publishOutcome({ kind: "invalid" }))
      return
    }

    this.runtime.detach(
      (async () => {
        try {
          const outcome = await this.resolveUseCase(
            PublishPullRequestUseCase,
          ).execute({
            proposalId: match[1]!,
            hashPrefix: match[2]!,
            onProgress: (update) =>
              notify(DeployPresenter.progress(update, "Deploy")),
          })

          await notify(DeployPresenter.publishOutcome(outcome))
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          await notify(ErrorPresenter.toText(error))
        }
      })(),
    )
  }
}
