import { randomUUID } from "node:crypto"

import { AgentMode } from "@/core/constants"
import { AppError } from "@/core/errors/app-error"

import { runErrors } from "../agent-error-codes"
import { AgentEvent } from "../gateways/agent-gateway"
import {
  LlmMessage,
  LlmProvider,
  LlmResponse,
  ToolResult,
} from "../gateways/llm-provider"
import { SessionHistoryStore } from "../gateways/session-history-store"
import { ToolRegistry } from "../gateways/tool-registry"
import { systemPrompt } from "./agent-prompts"

export const maxTurns = 25
export const toolNotAvailable = "tool not available"

export interface LlmPrices {
  inputPerMtokUsd: number
  outputPerMtokUsd: number
}

export interface AgentLoopOptions {
  prices: LlmPrices
  maxTurns?: number
  maxOutputTokens?: number
}

export interface AgentLoopInput {
  mode: AgentMode
  prompt: string
  /** Tools of this run, already restricted by the mode's policy. */
  registry: ToolRegistry
  /** Triage only: continue that stored conversation. */
  resumeId?: string
  /** Persist the conversation under the session id (triage). */
  persist: boolean
  maxBudgetUsd: number
  timeoutMs: number
  signal: AbortSignal
}

/**
 * The agent loop: model call -> tool calls -> model call..., until the model
 * answers, the budget/turn/time limits hit, or the run is cancelled. Pure
 * orchestration over ports; never throws (failures are `result` events).
 */
export class AgentLoop {
  private readonly turns: number
  private readonly maxOutputTokens: number

  constructor(
    private readonly provider: LlmProvider,
    private readonly history: SessionHistoryStore,
    private readonly options: AgentLoopOptions,
  ) {
    this.turns = options.maxTurns ?? maxTurns
    this.maxOutputTokens = options.maxOutputTokens ?? 4096
  }

  async *run(input: AgentLoopInput): AsyncGenerator<AgentEvent> {
    const sessionId = input.resumeId ?? randomUUID()
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), input.timeoutMs)
    const signal = AbortSignal.any([input.signal, timeout.signal])
    const denials: string[] = []
    let costUsd = 0
    let finalText = ""
    let error: string | undefined
    let messages: LlmMessage[] = []
    let committed = 0

    const stopReason = () =>
      timeout.signal.aborted ? runErrors.timeout : runErrors.cancelled

    try {
      yield { kind: "init", sessionId }

      if (input.resumeId) {
        messages = (await this.history.load(input.resumeId)) ?? []
      }

      messages.push({ role: "user", text: input.prompt })
      committed = messages.length

      for (let turn = 0; ; turn++) {
        if (signal.aborted) {
          error = stopReason()
          break
        }

        if (turn >= this.turns) {
          error = runErrors.maxTurns
          break
        }

        let response: LlmResponse

        try {
          response = await this.provider.complete({
            system: systemPrompt(input.mode),
            messages,
            tools: input.registry.definitions(),
            maxOutputTokens: this.maxOutputTokens,
            signal,
          })
        } catch (caught) {
          error = signal.aborted
            ? stopReason()
            : caught instanceof AppError
              ? caught.code
              : runErrors.internal
          break
        }

        costUsd += this.cost(response)
        messages.push({
          role: "assistant",
          text: response.text,
          toolCalls: response.toolCalls,
        })

        if (response.text.trim()) {
          yield { kind: "text", text: response.text }
        }

        if (response.toolCalls.length === 0) {
          finalText = response.text
          committed = messages.length
          break
        }

        const results: ToolResult[] = []
        const allowed = new Set(
          input.registry.definitions().map((tool) => tool.name),
        )

        for (const call of response.toolCalls) {
          if (signal.aborted) {
            results.push(this.result(call, "cancelled", true))
            continue
          }

          yield { kind: "tool", name: call.name }

          if (!allowed.has(call.name)) {
            denials.push(call.name)
            results.push(this.result(call, toolNotAvailable, true))
            continue
          }

          const output = await input.registry
            .execute(call.name, call.arguments, signal)
            .catch(() => ({ content: "tool failed", isError: true }))

          results.push(this.result(call, output.content, output.isError))
        }

        messages.push({ role: "tool", results })
        committed = messages.length

        if (costUsd >= input.maxBudgetUsd) {
          error = runErrors.maxBudget
          break
        }
      }
    } finally {
      clearTimeout(timer)
    }

    if (input.persist) {
      await this.history
        .save(sessionId, messages.slice(0, committed))
        .catch(() => {})
    }

    yield {
      kind: "result",
      ok: error === undefined,
      text: error === undefined ? finalText : "",
      sessionId,
      costUsd,
      denials,
      ...(error === undefined ? {} : { error }),
    }
  }

  private cost({ usage }: LlmResponse) {
    const { inputPerMtokUsd, outputPerMtokUsd } = this.options.prices

    return (
      (usage.inputTokens * inputPerMtokUsd +
        usage.outputTokens * outputPerMtokUsd) /
      1_000_000
    )
  }

  private result(
    call: { id: string; name: string },
    content: string,
    isError: boolean,
  ): ToolResult {
    return { callId: call.id, name: call.name, content, isError }
  }
}
