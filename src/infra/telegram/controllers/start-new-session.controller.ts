import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { StartNewSessionUseCase } from "@/domain/agent/application/use-cases/start-new-session"
import { HelpPresenter } from "../presenters/help-presenter"
import { sessionKeyOf } from "../telegram-context"

export class StartNewSessionController extends BaseController {
  async handle(context: Context) {
    await this.resolveUseCase(StartNewSessionUseCase).execute(
      sessionKeyOf(context),
    )
    await context.reply(HelpPresenter.newSession())
  }
}
