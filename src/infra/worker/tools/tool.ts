import { z } from "zod"

export interface ToolContext {
  /** Real path of the confined root of this run. */
  root: string
  signal: AbortSignal
}

export interface Tool {
  name: string
  description: string
  /** JSON Schema sent to the model. */
  parameters: Record<string, unknown>
  /** Runtime validation of the arguments the model produced. */
  schema: z.ZodType
  run(args: never, context: ToolContext): Promise<string>
}

export const maxReadBytes = 200 * 1024
export const maxGrepMatches = 200
export const maxGlobPaths = 500
export const maxWriteBytes = 500 * 1024
export const maxTestOutputBytes = 20 * 1024

export const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n[truncated]` : text

/** Defines a tool keeping the schema and the handler's argument type in sync. */
export const defineTool = <S extends z.ZodType>(tool: {
  name: string
  description: string
  parameters: Record<string, unknown>
  schema: S
  run: (args: z.infer<S>, context: ToolContext) => Promise<string>
}): Tool => tool as unknown as Tool
