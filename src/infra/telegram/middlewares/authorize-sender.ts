import type { Context, MiddlewareFn } from "grammy"
import { container } from "tsyringe"
import { AuthorizeSenderUseCase } from "@/domain/owner/application/use-cases/authorize-sender"
import { HelpPresenter } from "../presenters/help-presenter"

/**
 * Entry gate (pairing + owner only). Messages: only the owner passes and a
 * valid `/start <code>` pairs. Button taps: only the owner passes (answered
 * silently otherwise). Anyone else gets no reply at all.
 */
export function authorizeSender(): MiddlewareFn<Context> {
  return async (context, next) => {
    const authorize = container.resolve(AuthorizeSenderUseCase)

    if (!context.from || !context.chat) return

    if (context.callbackQuery) {
      const result = await authorize.execute({
        fromId: context.from.id,
        chatType: "private",
      })

      if (result.kind !== "owner") {
        await context.answerCallbackQuery().catch(() => {})
        return
      }

      await next()
      return
    }

    if (!context.message) return

    const result = await authorize.execute({
      fromId: context.from.id,
      chatType: context.chat.type,
      ...(context.message.text ? { text: context.message.text } : {}),
    })

    if (result.kind === "ignore") return

    if (result.kind === "paired") {
      await context.reply(HelpPresenter.paired())
      return
    }

    await next()
  }
}
