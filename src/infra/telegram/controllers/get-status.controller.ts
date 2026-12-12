import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { GetStatusUseCase } from "@/domain/audit/application/use-cases/get-status"
import { AuditPresenter } from "../presenters/audit-presenter"
import { sessionKeyOf } from "../telegram-context"

export class GetStatusController extends BaseController {
  async handle(context: Context) {
    const status = await this.resolveUseCase(GetStatusUseCase).execute(
      sessionKeyOf(context),
    )

    await context.reply(AuditPresenter.status(status))
  }
}
