/** One tool call requested by the model. */
export interface ToolCall {
  id: string
  name: string
  arguments: unknown
}

export interface ToolResult {
  callId: string
  name: string
  content: string
  isError: boolean
}

/** Provider-neutral conversation format; adapters translate it. */
export type LlmMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls: ToolCall[] }
  | { role: "tool"; results: ToolResult[] }

export interface ToolDefinition {
  name: string
  description: string
  /** JSON Schema of the arguments (type: object). */
  parameters: Record<string, unknown>
}

export interface LlmRequest {
  system: string
  messages: LlmMessage[]
  tools: ToolDefinition[]
  maxOutputTokens: number
  signal: AbortSignal
}

export interface LlmResponse {
  text: string
  toolCalls: ToolCall[]
  usage: { inputTokens: number; outputTokens: number }
  stopReason: "end" | "tool_use" | "max_tokens"
}

/** Port to a language model API. Failures are thrown as coded `AppError`. */
export abstract class LlmProvider {
  abstract complete(request: LlmRequest): Promise<LlmResponse>
}
