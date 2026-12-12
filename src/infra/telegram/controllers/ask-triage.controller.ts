import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { AskTriageUseCase } from "@/domain/agent/application/use-cases/ask-triage"
import { AgentPresenter } from "../presenters/agent-presenter"
import { sendLong } from "../send-long"
import { sessionKeyOf } from "../telegram-context"
import type { TelegramRuntime } from "../telegram-runtime"

export class AskTriageController extends BaseController {
  constructor(private readonly runtime: TelegramRuntime) {
    super()
  }

  /** Free text: read-only triage, detached so /cancelar is not queued behind it. */
  async handle(context: Context, text: string) {
    const key = sessionKeyOf(context)

    this.runtime.detach(
      this.runtime.withTyping(context, key, async () => {
        const askTriage = this.resolveUseCase(AskTriageUseCase)

        for await (const event of askTriage.execute({ ...key, prompt: text })) {
          const reply = AgentPresenter.present(event, "triage")

          if (!reply) continue
          if (reply.failure) this.runtime.log(reply.failure)
          if (reply.text)
            await sendLong((part) => context.reply(part), reply.text)
          if (reply.final) return
        }
      }),
    )
  }
}
