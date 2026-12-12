import { AppError } from "@/core/errors/app-error"
import { ToolDefinition } from "@/domain/agent/application/gateways/llm-provider"
import {
  ToolOutput,
  ToolRegistry,
} from "@/domain/agent/application/gateways/tool-registry"
import { Policy } from "@/domain/agent/application/services/tool-policy"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"

import { realRoot } from "./confine"
import {
  editFileTool,
  globTool,
  grepTool,
  readFileTool,
  writeFileTool,
} from "./fs-tools"
import { CallLogsTool, createLogsTools } from "./logs-tools"
import { createRunTestsTool } from "./run-tests-tool"
import { Tool } from "./tool"

export interface ToolRegistryOptions {
  policy: Policy
  /** Confined root: the repository (triage, read-only by policy) or the clone (fix). */
  root: string
  callLogsTool: CallLogsTool
  testTimeoutMs?: number
}

class PolicyToolRegistry extends ToolRegistry {
  constructor(
    private readonly tools: Map<string, Tool>,
    private readonly root: string,
  ) {
    super()
  }

  definitions(): ToolDefinition[] {
    return [...this.tools.values()].map(
      ({ name, description, parameters }) => ({
        name,
        description,
        parameters,
      }),
    )
  }

  async execute(
    name: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<ToolOutput> {
    const tool = this.tools.get(name)

    if (!tool) return { content: "tool not available", isError: true }

    const parsed = tool.schema.safeParse(args)

    if (!parsed.success) {
      return {
        content: `Invalid arguments: ${parsed.error.issues
          .map(
            (issue) => `${issue.path.join(".") || "input"}: ${issue.message}`,
          )
          .join("; ")}`,
        isError: true,
      }
    }

    try {
      const content = await tool.run(parsed.data as never, {
        root: this.root,
        signal,
      })

      return { content, isError: false }
    } catch (error) {
      if (error instanceof AppError) {
        return { content: error.message, isError: true }
      }

      const code = (error as NodeJS.ErrnoException).code

      return {
        content:
          code === "ENOENT" ? "No such file" : agentErrorCodes.toolFailed,
        isError: true,
      }
    }
  }
}

/** Builds the tools of one run: only the ones the policy lists, bound to the root. */
export function createToolRegistry(options: ToolRegistryOptions): ToolRegistry {
  const all: Tool[] = [
    readFileTool,
    grepTool,
    globTool,
    ...createLogsTools(options.callLogsTool),
    editFileTool,
    writeFileTool,
    ...(options.policy.testCommand
      ? [
          createRunTestsTool({
            command: options.policy.testCommand,
            ...(options.testTimeoutMs
              ? { timeoutMs: options.testTimeoutMs }
              : {}),
          }),
        ]
      : []),
  ]
  const allowed = new Set<string>(options.policy.tools)
  const tools = new Map(
    all
      .filter((tool) => allowed.has(tool.name))
      .map((tool) => [tool.name, tool]),
  )

  return new PolicyToolRegistry(tools, realRoot(options.root))
}
