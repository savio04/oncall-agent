import type { Context } from "grammy"
import { container } from "tsyringe"
import { BaseController } from "@/core/base-controller"
import { PublishApprovedProposalUseCase } from "@/domain/proposal/application/use-cases/publish-approved-proposal"
import { ResolveProposalActionUseCase } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import type { GithubConfig } from "@/infra/github/github-config"
import { ProposalPresenter } from "../presenters/proposal-presenter"
import {
  threadOptions,
  toInlineKeyboard,
  type Button,
} from "../telegram-context"

export class ResolveProposalActionController extends BaseController {
  /** Approve / confirm / reject / adjust buttons. Approve publishes (push + PR) when configured. */
  async handle(context: Context) {
    const message = context.callbackQuery?.message
    const data = context.callbackQuery?.data

    if (!message || !data) return

    const chatId = message.chat.id
    const options = threadOptions(
      message.is_topic_message ? (message.message_thread_id ?? 0) : 0,
    )
    const notify = async (text: string, buttons?: Button[][]) => {
      await context.api.sendMessage(chatId, text, {
        ...options,
        ...(buttons ? { reply_markup: toInlineKeyboard(buttons) } : {}),
      })
    }

    const result = await this.resolveUseCase(
      ResolveProposalActionUseCase,
    ).execute({ callbackData: data })

    // remove the buttons from the message so there is no second tap
    if (result.kind !== "confirm") {
      await context
        .editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } })
        .catch(() => {})
    }

    if (result.kind !== "approved") {
      const reply = ProposalPresenter.resolved(result)

      await notify(reply.text, reply.buttons)
      return
    }

    if (!container.isRegistered("PullRequestGateway")) {
      await notify(ProposalPresenter.publishingNotConfigured())
      return
    }

    await notify(ProposalPresenter.publishing())

    const published = await this.resolveUseCase(
      PublishApprovedProposalUseCase,
    ).execute({ proposalId: result.proposal.id })
    const baseBranch =
      container.resolve<GithubConfig>("GithubConfig").baseBranch
    const showPublish =
      published.kind === "pr" && container.isRegistered("CiGateway")

    await notify(
      ProposalPresenter.published(published, baseBranch),
      showPublish
        ? [[ProposalPresenter.publishButton(result.proposal)]]
        : undefined,
    )
  }
}
