import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { ListHistoryUseCase } from "@/domain/audit/application/use-cases/list-history"
import { AuditPresenter } from "../presenters/audit-presenter"
import { sendLong } from "../send-long"

export class ListHistoryController extends BaseController {
  async handle(context: Context) {
    const { entries, ownerTelegramId } = await this.resolveUseCase(
      ListHistoryUseCase,
    ).execute({ limit: 15 })

    await sendLong(
      (part) => context.reply(part),
      AuditPresenter.history(entries, ownerTelegramId),
    )
  }
}
