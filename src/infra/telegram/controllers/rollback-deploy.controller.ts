import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { AppError } from "@/core/errors/app-error"
import { RollbackDeployUseCase } from "@/domain/deploy/application/use-cases/rollback-deploy"
import { DeployPresenter } from "../presenters/deploy-presenter"
import { ErrorPresenter } from "../presenters/error-presenter"
import { threadOptions, toInlineKeyboard } from "../telegram-context"
import type { TelegramRuntime } from "../telegram-runtime"

const buttonPattern = /^([bB]):(\d{1,15})$/

export class RollbackDeployController extends BaseController {
  constructor(private readonly runtime: TelegramRuntime) {
    super()
  }

  /** `b:<run>` asks for confirmation; `B:<run>` runs it. Never runs on the first tap. */
  async handle(context: Context) {
    const message = context.callbackQuery?.message
    const data = context.callbackQuery?.data

    if (!message || !data) return

    const chatId = message.chat.id
    const options = threadOptions(
      message.is_topic_message ? (message.message_thread_id ?? 0) : 0,
    )
    const notify = async (
      text: string | null,
      buttons?: ReturnType<typeof DeployPresenter.confirmRollbackButtons>,
    ) => {
      if (!text) return
      await context.api.sendMessage(chatId, text, {
        ...options,
        ...(buttons ? { reply_markup: toInlineKeyboard(buttons) } : {}),
      })
    }

    await context
      .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
      .catch(() => {})

    const match = buttonPattern.exec(data)

    if (!match) {
      await notify(DeployPresenter.invalidButton())
      return
    }

    const confirmed = match[1] === "B"
    const runId = match[2]!

    this.runtime.detach(
      (async () => {
        try {
          const outcome = await this.resolveUseCase(
            RollbackDeployUseCase,
          ).execute({
            runId,
            confirmed,
            onProgress: (update) =>
              notify(DeployPresenter.progress(update, "Rollback")),
          })

          await notify(
            DeployPresenter.rollbackOutcome(outcome),
            outcome.kind === "needs_confirmation"
              ? DeployPresenter.confirmRollbackButtons(outcome.deploy.runId)
              : undefined,
          )
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          await notify(ErrorPresenter.toText(error))
        }
      })(),
    )
  }
}
