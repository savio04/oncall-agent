import type { Deploy } from "@/domain/deploy/application/gateways/ci-gateway"
import type { DeployProgress } from "@/domain/deploy/application/deploy-progress"
import type { PublishPullRequestOutcome } from "@/domain/deploy/application/use-cases/publish-pull-request"
import type { RollbackDeployOutcome } from "@/domain/deploy/application/use-cases/rollback-deploy"
import type { Button } from "../telegram-context"
import { ErrorPresenter } from "./error-presenter"

const formatTime = (iso: string) => iso.slice(0, 16).replace("T", " ")

/** pt-BR rendering of publish and rollback. */
export class DeployPresenter {
  /** `null` when the update needs no message. */
  static progress(
    update: DeployProgress,
    label: "Deploy" | "Rollback",
  ): string | null {
    switch (update.kind) {
      case "merged":
        return `Merge feito no ${update.baseBranch}.`
      case "started":
        return label === "Rollback" ? "Rollback iniciado." : null
      case "in_progress":
        return `${label}: em andamento…`
      case "completed":
        return update.conclusion === "success"
          ? `${label}: concluído com sucesso. ${update.url}`
          : `${label}: terminou com "${update.conclusion ?? "desconhecido"}". ${update.url}`
      case "timed_out":
        return `${label}: parei de acompanhar (demorou demais). Ele segue no GitHub.`
    }
  }

  /** Message for outcomes that progress updates did not already report. */
  static publishOutcome(outcome: PublishPullRequestOutcome): string | null {
    switch (outcome.kind) {
      case "invalid":
        return "Botão inválido ou proposta desconhecida."
      case "not_ready":
        return `Esta proposta não está pronta para publicar (${outcome.status}).`
      case "busy":
        return "Já há uma publicação em andamento."
      case "no_approved_commit":
        return "Não achei o commit aprovado desta proposta; por segurança não publiquei."
      case "already_published":
        return "Esta proposta já foi publicada."
      case "merged_only":
        return "Não há workflow de deploy configurado (DEPLOY_WORKFLOW), então só fiz o merge. Publique pelo seu processo de sempre."
      case "run_not_found":
        return "Disparei o deploy, mas não achei o run para acompanhar. Veja a aba Actions."
      case "deploy_failed":
        return `O merge foi feito, mas o deploy falhou ao iniciar: ${ErrorPresenter.toText(outcome.error)}`
      case "completed":
      case "timed_out":
        return null
    }
  }

  static rollbackOutcome(outcome: RollbackDeployOutcome): string | null {
    switch (outcome.kind) {
      case "needs_confirmation":
        return `Confirma o rollback para o deploy ${outcome.deploy.runId}? Isso re-executa o workflow naquele commit.`
      case "busy":
        return "Já há uma publicação em andamento."
      case "failed":
        return `Rollback: ${ErrorPresenter.toText(outcome.error)}`
      case "completed":
      case "timed_out":
        return null
    }
  }

  static confirmRollbackButtons(runId: number): Button[][] {
    return [[{ text: "Confirmar rollback", data: `B:${runId}` }]]
  }

  static deploysList(deploys: Deploy[]): {
    text: string
    buttons?: Button[][]
  } {
    if (deploys.length === 0) {
      return { text: "Não achei deploys bem-sucedidos para voltar." }
    }

    return {
      text: "Para qual deploy quer voltar?",
      buttons: deploys.map((deploy) => [
        {
          text: `${formatTime(deploy.at)} · ${deploy.sha.slice(0, 7)}`,
          data: `b:${deploy.runId}`,
        },
      ]),
    }
  }

  static invalidButton() {
    return "Botão inválido."
  }
}
