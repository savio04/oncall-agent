import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"
import {
  LlmMessage,
  LlmProvider,
  LlmRequest,
  LlmResponse,
} from "@/domain/agent/application/gateways/llm-provider"

import { postJson } from "./post-json"

export interface ProviderOptions {
  apiKey: string
  model: string
  baseUrl?: string
  fetchImplementation?: typeof fetch
  retries?: number
  backoffMs?: number
}

type OpenAiMessage = Record<string, unknown>

function toOpenAiMessages(
  system: string,
  messages: LlmMessage[],
): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: "system", content: system }]

  for (const message of messages) {
    if (message.role === "user") {
      out.push({ role: "user", content: message.text })
    } else if (message.role === "assistant") {
      out.push({
        role: "assistant",
        content: message.text || null,
        ...(message.toolCalls.length > 0
          ? {
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: "function",
                function: {
                  name: call.name,
                  arguments: JSON.stringify(call.arguments ?? {}),
                },
              })),
            }
          : {}),
      })
    } else {
      for (const result of message.results) {
        out.push({
          role: "tool",
          tool_call_id: result.callId,
          content: result.content,
        })
      }
    }
  }

  return out
}

function parseArguments(raw: unknown): unknown {
  if (typeof raw !== "string" || raw.trim() === "") return {}

  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

interface ChatCompletion {
  choices?: {
    finish_reason?: string
    message?: {
      content?: string | null
      tool_calls?: {
        id?: string
        function?: { name?: string; arguments?: string }
      }[]
    }
  }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number }
}

/** OpenAI Chat Completions (`/v1/chat/completions`) with function tools. */
export class OpenAiProvider implements LlmProvider {
  private readonly baseUrl: string
  private readonly fetchImplementation: typeof fetch

  constructor(private readonly options: ProviderOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com").replace(
      /\/+$/,
      "",
    )
    this.fetchImplementation = options.fetchImplementation ?? fetch
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const payload = (await postJson({
      url: `${this.baseUrl}/v1/chat/completions`,
      headers: { authorization: `Bearer ${this.options.apiKey}` },
      body: {
        model: this.options.model,
        messages: toOpenAiMessages(request.system, request.messages),
        max_completion_tokens: request.maxOutputTokens,
        ...(request.tools.length > 0
          ? {
              tools: request.tools.map((tool) => ({
                type: "function",
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                },
              })),
            }
          : {}),
      },
      signal: request.signal,
      secret: this.options.apiKey,
      fetchImplementation: this.fetchImplementation,
      retries: this.options.retries ?? 2,
      backoffMs: this.options.backoffMs ?? 500,
    })) as ChatCompletion

    const choice = payload.choices?.[0]

    if (!choice?.message) {
      throw new AppError(
        "LLM API answer has no choice",
        agentErrorCodes.llmBadResponse,
      )
    }

    const toolCalls = (choice.message.tool_calls ?? []).flatMap(
      (call, index) =>
        call.function?.name
          ? [
              {
                id: call.id ?? `call_${index}`,
                name: call.function.name,
                arguments: parseArguments(call.function.arguments),
              },
            ]
          : [],
    )

    return {
      text: choice.message.content ?? "",
      toolCalls,
      usage: {
        inputTokens: payload.usage?.prompt_tokens ?? 0,
        outputTokens: payload.usage?.completion_tokens ?? 0,
      },
      stopReason:
        toolCalls.length > 0
          ? "tool_use"
          : choice.finish_reason === "length"
            ? "max_tokens"
            : "end",
    }
  }
}
