import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { AppError } from "@/core/errors/app-error"
import { ListDeploysUseCase } from "@/domain/deploy/application/use-cases/list-deploys"
import { DeployPresenter } from "../presenters/deploy-presenter"
import { ErrorPresenter } from "../presenters/error-presenter"
import { toInlineKeyboard } from "../telegram-context"
import type { TelegramRuntime } from "../telegram-runtime"

export class ListRollbackDeploysController extends BaseController {
  constructor(private readonly runtime: TelegramRuntime) {
    super()
  }

  /** /rollback: lists the last successful deploys as buttons. */
  async handle(context: Context) {
    this.runtime.detach(
      (async () => {
        try {
          const { deploys } = await this.resolveUseCase(
            ListDeploysUseCase,
          ).execute({ limit: 5 })
          const message = DeployPresenter.deploysList(deploys)

          await context.reply(message.text, {
            ...(message.buttons
              ? { reply_markup: toInlineKeyboard(message.buttons) }
              : {}),
          })
        } catch (error) {
          if (!(error instanceof AppError)) throw error
          await context.reply(ErrorPresenter.toText(error))
        }
      })(),
    )
  }
}
