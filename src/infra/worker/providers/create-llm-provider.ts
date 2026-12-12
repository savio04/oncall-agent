import { LlmProvider } from "@/domain/agent/application/gateways/llm-provider"

import { AnthropicProvider } from "./anthropic-provider"
import { OpenAiProvider, ProviderOptions } from "./openai-provider"

export type LlmProviderName = "openai" | "anthropic"

export function createLlmProvider(
  name: LlmProviderName,
  options: ProviderOptions,
): LlmProvider {
  return name === "anthropic"
    ? new AnthropicProvider(options)
    : new OpenAiProvider(options)
}
