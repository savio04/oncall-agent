import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { z } from "zod"

import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"

import { defineTool, Tool, truncate } from "./tool"

const maxLogsOutput = 50_000

/** Calls one tool of logs-mcp (results are already masked there). */
export type CallLogsTool = (
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<string>

/** Stateless MCP call over StreamableHTTP: connect, call, close. */
export function mcpLogsCaller(url: string): CallLogsTool {
  return async (name, args, signal) => {
    const client = new Client({ name: "oncall-worker", version: "0.0.0" })

    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url)), {
        signal,
      })

      const result = (await client.callTool(
        { name, arguments: args },
        undefined,
        { signal },
      )) as { isError?: boolean; content?: { type: string; text?: string }[] }
      const text = (result.content ?? [])
        .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
        .join("\n")

      if (result.isError) {
        throw new AppError(
          text.slice(0, 300) || "Logs tool failed",
          agentErrorCodes.toolFailed,
        )
      }

      return truncate(text, maxLogsOutput)
    } catch (error) {
      if (error instanceof AppError) throw error

      throw new AppError(
        "Logs service is unavailable",
        agentErrorCodes.toolFailed,
      )
    } finally {
      await client.close().catch(() => {})
    }
  }
}

export function createLogsTools(call: CallLogsTool): Tool[] {
  return [
    defineTool({
      name: "list_log_sources",
      description:
        "Lists the available log sources (usually one per app) with size and last modification. Call it first when you do not know the app names.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      schema: z.object({}),
      run: (args, { signal }) => call("list_log_sources", args, signal),
    }),
    defineTool({
      name: "search_logs",
      description:
        "Searches already-masked application log lines (personal data and secrets removed), grouping repeated ones.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description:
              "log source name (see list_log_sources); omit to search all sources",
          },
          query: { type: "string", description: "text to look for" },
          since: { type: "string", description: "window, e.g. 30m, 2h, 1d" },
          level: {
            type: "string",
            enum: ["debug", "info", "warn", "error", "fatal"],
          },
          limit: { type: "integer", minimum: 1, maximum: 500 },
        },
        additionalProperties: false,
      },
      schema: z.object({
        source: z.string().optional(),
        query: z.string().max(200).optional(),
        since: z.string().optional(),
        level: z.enum(["debug", "info", "warn", "error", "fatal"]).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      run: (args, { signal }) => call("search_logs", args, signal),
    }),
    defineTool({
      name: "error_summary",
      description:
        "Summary of the period's errors, grouped, with count and first/last occurrence.",
      parameters: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "log source name; omit to cover all sources",
          },
          since: { type: "string", description: "window, e.g. 30m, 2h, 1d" },
        },
        additionalProperties: false,
      },
      schema: z.object({
        source: z.string().optional(),
        since: z.string().optional(),
      }),
      run: (args, { signal }) => call("error_summary", args, signal),
    }),
  ]
}
