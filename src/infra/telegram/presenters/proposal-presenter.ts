import type { Proposal } from "@/domain/proposal/enterprise/entities/proposal"
import type { PresentProposalUseCaseResponse } from "@/domain/proposal/application/use-cases/present-proposal"
import type { ResolveProposalActionUseCaseResponse } from "@/domain/proposal/application/use-cases/resolve-proposal-action"
import type { PublishApprovedProposalUseCaseResponse } from "@/domain/proposal/application/use-cases/publish-approved-proposal"
import {
  encodeCallbackData,
  type ProposalButton,
} from "@/domain/proposal/application/services/callback-data"
import type {
  BlockReason,
  Finding,
  FlagReason,
} from "@/domain/proposal/application/services/sensitive-files"
import type { Button } from "../telegram-context"
import { ErrorPresenter } from "./error-presenter"

const blockReasons: Record<BlockReason, string> = {
  invalid_control_characters:
    "nome de arquivo inválido (caracteres de controle)",
  outside_repository: "caminho fora do repositório",
  git_internal: "pasta interna do Git",
  git_attributes: "pode fazer o Git executar código",
  cloud_or_ssh_credentials: "credenciais de acesso (nuvem ou SSH)",
  env_secrets: "arquivo de segredos do ambiente",
  secret_key_or_certificate: "chave ou certificado secreto",
  ssh_key: "chave SSH",
  package_manager_credentials:
    "arquivo com credenciais de gerenciador de pacotes ou rede",
  credentials_file: "arquivo de credenciais",
  secrets_file: "arquivo de segredos",
  service_account_key: "chave de conta de serviço (nuvem)",
  password_file: "arquivo de senhas",
}

const flagReasons: Record<FlagReason, string> = {
  ci_config: "configuração de CI (roda automaticamente no servidor)",
  lockfile: "arquivo de versões travadas das dependências",
  container_config: "configuração de contêiner (Docker)",
  package_manifest: "scripts e dependências do projeto",
  submodules: "define repositórios externos (submódulos)",
  env_template: "modelo de variáveis de ambiente",
  symlink: "link simbólico (pode apontar para fora do projeto)",
}

const buttonLabels: Record<ProposalButton["action"], string> = {
  approve: "Aprovar",
  reject: "Recusar",
  adjust: "Ajustar",
  confirm: "Aprovar mesmo assim",
}

const testsLines = {
  pass: "Testes: passaram.",
  fail: "Testes: FALHARAM (pedirei uma confirmação extra).",
  none: "Testes: não rodei.",
}

function list(
  title: string,
  findings: Finding[],
  reasons: Record<string, string>,
) {
  return findings.length > 0
    ? [
        title,
        ...findings.map(
          (finding) =>
            `• ${finding.file} — ${reasons[finding.reason] ?? finding.reason}`,
        ),
        "",
      ]
    : []
}

export interface ProposalMessage {
  /** Diff to send first, in parts (only for a real proposal). */
  diff?: string
  text: string
  buttons?: Button[][]
}

/** pt-BR rendering of proposals, button results and publication results. */
export class ProposalPresenter {
  static toButton(button: ProposalButton): Button {
    return {
      text: buttonLabels[button.action],
      data: encodeCallbackData(button),
    }
  }

  static present(result: PresentProposalUseCaseResponse): ProposalMessage {
    if (result.kind === "empty") {
      return { text: "O agente não alterou nenhum arquivo." }
    }

    if (result.kind === "too_large") {
      return {
        text: `A alteração é grande demais para revisar por aqui (${result.fileCount} arquivos). Peça algo menor.`,
      }
    }

    if (result.kind === "blocked") {
      return {
        text: [
          "Recusei esta proposta: ela mexe em arquivos que não posso aprovar.",
          "",
          ...list("Bloqueados:", result.blocked, blockReasons),
        ]
          .join("\n")
          .trim(),
      }
    }

    const text = [
      result.summary.trim(),
      "",
      `Arquivos (${result.files.length}):`,
      ...result.files.map((file) => `• ${file}`),
      "",
      ...list("Atenção:", result.flagged, flagReasons),
      testsLines[result.testsResult],
    ]
      .join("\n")
      .trim()

    return {
      diff: result.diff,
      text,
      buttons: [
        result.buttons.map((button) => ProposalPresenter.toButton(button)),
      ],
    }
  }

  /** `null` for `approved`: the caller publishes instead of just notifying. */
  static resolved(
    result: Exclude<ResolveProposalActionUseCaseResponse, { kind: "approved" }>,
  ): ProposalMessage {
    switch (result.kind) {
      case "invalid":
        return { text: "Proposta desconhecida ou expirada." }
      case "already":
        return {
          text: result.status
            ? `Esta proposta já foi tratada (${result.status}).`
            : "Esta proposta já foi tratada.",
        }
      case "rejected":
        return { text: "Proposta recusada. Nada foi publicado." }
      case "adjust":
        return {
          text: "Encerrei esta proposta. Envie /corrigir com o ajuste que quer (descreva o problema inteiro, pois começo de novo).",
        }
      case "stale":
        return {
          text:
            result.reason === "unverifiable"
              ? "Não consegui conferir o clone com segurança. Peça uma nova proposta."
              : "O código mudou depois da proposta. Peça uma nova proposta.",
        }
      case "confirm":
        return {
          text: "Os testes falharam nesta proposta. Aprovar mesmo assim?",
          buttons: [
            result.buttons.map((button) => ProposalPresenter.toButton(button)),
          ],
        }
    }
  }

  static publishing() {
    return "Aprovado. Publicando…"
  }

  static publishingNotConfigured() {
    return "Aprovado, mas a publicação não está configurada."
  }

  static published(
    result: PublishApprovedProposalUseCaseResponse,
    baseBranch: string,
  ): string {
    if (result.kind === "pr") return `PR aberto: ${result.url}`

    if (result.kind === "base_moved") {
      return `A branch ${baseBranch} andou desde a proposta. Peça uma nova proposta sobre o código atual; nada foi enviado.`
    }

    if (result.reason === "not_approved") {
      return "Esta proposta não está aprovada."
    }

    return `Não consegui publicar: ${result.error ? ErrorPresenter.toText(result.error) : "erro desconhecido"}`
  }

  static publishButton(proposal: Proposal): Button {
    return {
      text: "Publicar",
      data: `p:${proposal.id}:${proposal.diffHash.slice(0, 16)}`,
    }
  }
}
