import type { AuditEntry } from "@/domain/audit/enterprise/entities/audit-entry"
import type { Session } from "@/domain/agent/enterprise/entities/session"

const labels: Record<string, string> = {
  proposal_created: "proposta criada",
  proposal_approved: "proposta aprovada",
  proposal_rejected: "proposta recusada",
  proposal_stale: "proposta expirada (código mudou)",
  base_moved: "base mudou, nada enviado",
  pushed: "branch enviada",
  pr_opened: "PR aberto",
  publish_failed: "falha ao publicar",
  merged: "merge feito",
  merge_failed: "merge recusado",
  deploy_dispatched: "deploy disparado",
  deploy_success: "deploy concluído",
  deploy_failed: "deploy falhou",
  deploy_timed_out: "deploy sem acompanhamento (tempo)",
  rollback_started: "rollback iniciado",
  rollback_success: "rollback concluído",
  rollback_failed: "rollback falhou",
}

const label = (action: string) =>
  labels[action] ?? action.replace(/^(deploy|rollback)_/, "$1: ")

const when = (date: Date) =>
  date.toISOString().slice(0, 16).replace("T", " ") + " UTC"

function line(entry: AuditEntry, who: string): string {
  const parts = [`${when(entry.at)} · ${who} · ${label(entry.action)}`]

  if (entry.proposalId) parts.push(`proposta ${entry.proposalId}`)
  if (entry.sha) parts.push(`sha ${entry.sha.slice(0, 7)}`)
  if (entry.pr !== null) parts.push(`PR #${entry.pr}`)

  return parts.join(" · ")
}

/** pt-BR rendering of /historico and /status. */
export class AuditPresenter {
  /** Every action requires the paired owner, so "who" is always them. */
  static history(entries: AuditEntry[], ownerTelegramId: number | null) {
    const who = ownerTelegramId === null ? "bot" : `dono ${ownerTelegramId}`

    return entries.length > 0
      ? ["Últimas ações:", ...entries.map((entry) => line(entry, who))].join(
          "\n",
        )
      : "Ainda não fiz nenhuma ação."
  }

  static status(input: {
    session: Session | null
    spentToday: number
    maxPerDayUsd: number
    lastDeployEntry: AuditEntry | null
  }) {
    const { session, lastDeployEntry } = input

    return [
      session
        ? `Sessão: ativa (${session.mode}), atualizada em ${when(session.updatedAt)}.`
        : "Sessão: nenhuma neste tópico (use uma pergunta ou /novo).",
      `Gasto hoje: US$ ${input.spentToday.toFixed(2)} de US$ ${input.maxPerDayUsd.toFixed(2)}.`,
      lastDeployEntry
        ? `Último deploy: ${label(lastDeployEntry.action)} em ${when(lastDeployEntry.at)}${lastDeployEntry.proposalId ? ` (proposta ${lastDeployEntry.proposalId})` : ""}.`
        : "Último deploy: nenhum registrado.",
    ].join("\n")
  }
}
