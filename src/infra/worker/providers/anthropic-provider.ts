import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"
import {
  LlmMessage,
  LlmProvider,
  LlmRequest,
  LlmResponse,
} from "@/domain/agent/application/gateways/llm-provider"

import { ProviderOptions } from "./openai-provider"
import { postJson } from "./post-json"

type Block = Record<string, unknown>

function toAnthropicMessages(
  messages: LlmMessage[],
): { role: string; content: Block[] | string }[] {
  return messages.map((message) => {
    if (message.role === "user") {
      return { role: "user", content: message.text }
    }

    if (message.role === "assistant") {
      const content: Block[] = [
        ...(message.text.trim() ? [{ type: "text", text: message.text }] : []),
        ...message.toolCalls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.name,
          input: call.arguments ?? {},
        })),
      ]

      return {
        role: "assistant",
        content:
          content.length > 0 ? content : [{ type: "text", text: "(no text)" }],
      }
    }

    return {
      role: "user",
      content: message.results.map((result) => ({
        type: "tool_result",
        tool_use_id: result.callId,
        content: result.content,
        ...(result.isError ? { is_error: true } : {}),
      })),
    }
  })
}

interface MessagesResponse {
  content?: {
    type?: string
    text?: string
    id?: string
    name?: string
    input?: unknown
  }[]
  stop_reason?: string
  usage?: {
    input_tokens?: number
    output_tokens?: number
    cache_creation_input_tokens?: number
    cache_read_input_tokens?: number
  }
}

/** Anthropic Messages (`/v1/messages`) with tools. */
export class AnthropicProvider implements LlmProvider {
  private readonly baseUrl: string
  private readonly fetchImplementation: typeof fetch

  constructor(private readonly options: ProviderOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.anthropic.com").replace(
      /\/+$/,
      "",
    )
    this.fetchImplementation = options.fetchImplementation ?? fetch
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const payload = (await postJson({
      url: `${this.baseUrl}/v1/messages`,
      headers: {
        "x-api-key": this.options.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: {
        model: this.options.model,
        max_tokens: request.maxOutputTokens,
        system: request.system,
        messages: toAnthropicMessages(request.messages),
        ...(request.tools.length > 0
          ? {
              tools: request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: tool.parameters,
              })),
            }
          : {}),
      },
      signal: request.signal,
      secret: this.options.apiKey,
      fetchImplementation: this.fetchImplementation,
      retries: this.options.retries ?? 2,
      backoffMs: this.options.backoffMs ?? 500,
    })) as MessagesResponse

    if (!Array.isArray(payload.content)) {
      throw new AppError(
        "LLM API answer has no content",
        agentErrorCodes.llmBadResponse,
      )
    }

    const text = payload.content
      .filter((block) => block.type === "text" && block.text)
      .map((block) => block.text)
      .join("\n")
    const toolCalls = payload.content.flatMap((block) =>
      block.type === "tool_use" && block.id && block.name
        ? [{ id: block.id, name: block.name, arguments: block.input ?? {} }]
        : [],
    )
    const usage = payload.usage ?? {}

    return {
      text,
      toolCalls,
      usage: {
        inputTokens:
          (usage.input_tokens ?? 0) +
          (usage.cache_creation_input_tokens ?? 0) +
          (usage.cache_read_input_tokens ?? 0),
        outputTokens: usage.output_tokens ?? 0,
      },
      stopReason:
        toolCalls.length > 0
          ? "tool_use"
          : payload.stop_reason === "max_tokens"
            ? "max_tokens"
            : "end",
    }
  }
}
