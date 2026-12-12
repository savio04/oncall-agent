import { ToolDefinition } from "./llm-provider"

export interface ToolOutput {
  content: string
  isError: boolean
}

/**
 * The tools one run may use (already restricted by the mode's policy and
 * bound to the confined root). `execute` never throws: failures come back as
 * `isError` output for the model to read.
 */
export abstract class ToolRegistry {
  abstract definitions(): ToolDefinition[]
  abstract execute(
    name: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<ToolOutput>
}
