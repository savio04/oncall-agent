import type { Context } from "grammy"
import { BaseController } from "@/core/base-controller"
import { HelpPresenter } from "../presenters/help-presenter"

export class ShowHelpController extends BaseController {
  async handle(context: Context) {
    await context.reply(HelpPresenter.help())
  }
}

export class RejectUnknownCommandController extends BaseController {
  async handle(context: Context) {
    await context.reply(HelpPresenter.unknownCommand())
  }
}

export class RejectNonTextController extends BaseController {
  async handle(context: Context) {
    await context.reply(HelpPresenter.textOnly())
  }
}
