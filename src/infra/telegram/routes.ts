import type { Bot } from "grammy"
import { container } from "tsyringe"
import { AskTriageController } from "./controllers/ask-triage.controller"
import { CancelRunController } from "./controllers/cancel-run.controller"
import { GetStatusController } from "./controllers/get-status.controller"
import { ListHistoryController } from "./controllers/list-history.controller"
import { ListRollbackDeploysController } from "./controllers/list-rollback-deploys.controller"
import { PublishPullRequestController } from "./controllers/publish-pull-request.controller"
import { RequestFixController } from "./controllers/request-fix.controller"
import { ResolveProposalActionController } from "./controllers/resolve-proposal-action.controller"
import { RollbackDeployController } from "./controllers/rollback-deploy.controller"
import {
  RejectNonTextController,
  RejectUnknownCommandController,
  ShowHelpController,
} from "./controllers/show-help.controller"
import { StartNewSessionController } from "./controllers/start-new-session.controller"
import type { TelegramRuntime } from "./telegram-runtime"

const commandPattern = /^\/(\w+)(?:@\w+)?(?:\s+[\s\S]*)?$/

/**
 * Command and button routing. Anything that needs GitHub CI (publish,
 * rollback) only exists when the "CiGateway" is registered.
 */
export function registerRoutes(bot: Bot, runtime: TelegramRuntime) {
  const showHelp = new ShowHelpController()
  const startNewSession = new StartNewSessionController()
  const cancelRun = new CancelRunController()
  const getStatus = new GetStatusController()
  const listHistory = new ListHistoryController()
  const askTriage = new AskTriageController(runtime)
  const requestFix = new RequestFixController(runtime)
  const rejectUnknownCommand = new RejectUnknownCommandController()
  const rejectNonText = new RejectNonTextController()
  const resolveProposalAction = new ResolveProposalActionController()
  const hasDeploy = container.isRegistered("CiGateway")
  const publishPullRequest = new PublishPullRequestController(runtime)
  const rollbackDeploy = new RollbackDeployController(runtime)
  const listRollbackDeploys = new ListRollbackDeploysController(runtime)

  bot.on("callback_query:data", async (context) => {
    await context.answerCallbackQuery().catch(() => {})

    const data = context.callbackQuery.data

    if (hasDeploy && data.startsWith("p:")) {
      await publishPullRequest.handle(context)
    } else if (hasDeploy && /^[bB]:/.test(data)) {
      await rollbackDeploy.handle(context)
    } else {
      await resolveProposalAction.handle(context)
    }
  })

  bot.on("message", async (context) => {
    const text = context.msg.text

    if (text === undefined) return rejectNonText.handle(context)

    const command = commandPattern.exec(text)?.[1]?.toLowerCase()

    switch (command) {
      case undefined:
        return askTriage.handle(context, text)
      case "start":
        return showHelp.handle(context)
      case "novo":
        return startNewSession.handle(context)
      case "corrigir":
        return requestFix.handle(
          context,
          text.replace(/^\/\w+(?:@\w+)?\s*/, "").trim(),
        )
      case "rollback":
        return hasDeploy
          ? listRollbackDeploys.handle(context)
          : rejectUnknownCommand.handle(context)
      case "historico":
        return listHistory.handle(context)
      case "status":
        return getStatus.handle(context)
      case "cancelar":
        return cancelRun.handle(context)
      default:
        return rejectUnknownCommand.handle(context)
    }
  })
}
