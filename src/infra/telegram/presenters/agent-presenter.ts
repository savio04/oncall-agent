import type { RunEvent } from "@/domain/agent/application/use-cases/run-agent"
import { budgetRefusalReasons } from "@/domain/agent/application/agent-error-codes"

export type AgentFlow = "triage" | "fix"

export interface AgentReply {
  text: string | null
  /** Nothing else is expected from the agent after this reply. */
  final: boolean
  /** Technical detail for the process log (never sent to the chat). */
  failure?: string
}

function failureText(error?: string): string | null {
  switch (error) {
    case "cancelled":
      return null // /cancelar already answered
    case "timeout":
      return "Demorei demais e interrompi. Tente uma pergunta mais específica."
    case "error_max_budget_usd":
      return "Parei por limite de custo desta pergunta. Tente algo mais específico ou use /novo."
    case "LLM_AUTH_FAILED":
      return "O provedor de IA recusou a chave (inválida, sem saldo ou sem acesso ao modelo). Confira LLM_API_KEY e LLM_MODEL no .env."
    case "LLM_RATE_LIMITED":
      return "O provedor de IA limitou o uso (limite de requisições ou de saldo). Tente de novo em instantes."
    case "LLM_REQUEST_REJECTED":
      return "O provedor de IA recusou o pedido (modelo inexistente ou parâmetro inválido). Confira LLM_MODEL no .env."
    default:
      return "Não consegui concluir. Tente de novo; se persistir, use /novo."
  }
}

/** pt-BR rendering of the events of an agent run. */
export class AgentPresenter {
  /** `null` = nothing to say for this event (keep reading). */
  static present(event: RunEvent, flow: AgentFlow): AgentReply | null {
    if (event.kind === "refused") {
      return { text: AgentPresenter.refusal(event), final: true }
    }

    if (event.kind === "busy") {
      return {
        text: "Ainda estou trabalhando nisso. Use /cancelar para interromper.",
        final: true,
      }
    }

    if (event.kind === "unavailable") {
      return {
        text:
          flow === "triage"
            ? "O agente está indisponível. Tente de novo em instantes."
            : "Não consegui preparar a correção agora. Tente de novo em instantes.",
        final: true,
      }
    }

    if (event.kind !== "result") return null

    if (!event.ok) {
      return {
        text: failureText(event.error),
        final: true,
        failure: `${flow} failed: ${event.error ?? "?"}`,
      }
    }

    if (flow === "fix") return null // the proposal is built from `fixed`

    let text = event.text.trim() || "O agente não devolveu texto."

    if (event.denials.length > 0) {
      text += `\n\n(Bloqueei ferramentas que o agente tentou usar: ${[...new Set(event.denials)].join(", ")}.)`
    }

    return { text, final: false }
  }

  static refusal(event: {
    reason: string
    spentToday?: number
    limitUsd?: number
  }) {
    if (event.reason === budgetRefusalReasons.dailyLimitReached) {
      return `Limite diário atingido (US$ ${(event.spentToday ?? 0).toFixed(2)} de US$ ${(event.limitUsd ?? 0).toFixed(2)}).`
    }

    return "Não posso atender este pedido agora."
  }
}
