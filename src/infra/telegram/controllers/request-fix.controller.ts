import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { PresentProposalUseCase } from "@/domain/proposal/application/use-cases/present-proposal"
import { RequestFixUseCase } from "@/domain/proposal/application/use-cases/request-fix"
import { AgentPresenter } from "../presenters/agent-presenter"
import { HelpPresenter } from "../presenters/help-presenter"
import { ProposalPresenter } from "../presenters/proposal-presenter"
import { sendLong } from "../send-long"
import { sessionKeyOf, toInlineKeyboard } from "../telegram-context"
import type { TelegramRuntime } from "../telegram-runtime"

export class RequestFixController extends BaseController {
  constructor(private readonly runtime: TelegramRuntime) {
    super()
  }

  /** /corrigir: agent in the clone -> diff -> proposal with buttons. Nothing reaches GitHub without Approve. */
  async handle(context: Context, instruction: string) {
    if (!instruction) {
      await context.reply(HelpPresenter.fixNeedsInstruction())
      return
    }

    const key = sessionKeyOf(context)

    this.runtime.detach(
      this.runtime.withTyping(context, key, async () => {
        const requestFix = this.resolveUseCase(RequestFixUseCase)

        for await (const event of requestFix.execute({ ...key, instruction })) {
          if (event.kind === "fixed") {
            // the worker has finished (`fixed` only comes after the result): now it is safe to read the diff
            const result = await this.resolveUseCase(
              PresentProposalUseCase,
            ).execute({
              workspace: event.workspace,
              summary: event.summary,
              testsResult: "none",
            })
            const message = ProposalPresenter.present(result)

            if (message.diff) {
              await sendLong((part) => context.reply(part), message.diff)
            }

            await context.reply(message.text, {
              ...(message.buttons
                ? { reply_markup: toInlineKeyboard(message.buttons) }
                : {}),
            })
            return
          }

          const reply = AgentPresenter.present(event, "fix")

          if (!reply) continue
          if (reply.failure) this.runtime.log(reply.failure)
          if (reply.text) await context.reply(reply.text)
          if (reply.final) return
        }
      }),
    )
  }
}
