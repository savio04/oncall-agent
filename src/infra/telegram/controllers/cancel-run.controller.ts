import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { CancelRunUseCase } from "@/domain/agent/application/use-cases/cancel-run"
import { HelpPresenter } from "../presenters/help-presenter"
import { sessionKeyOf } from "../telegram-context"

export class CancelRunController extends BaseController {
  async handle(context: Context) {
    const wasRunning = await this.resolveUseCase(CancelRunUseCase).execute(
      sessionKeyOf(context),
    )

    await context.reply(HelpPresenter.cancelled(wasRunning))
  }
}
