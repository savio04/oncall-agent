import { createServer, type Server } from "node:http"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { container } from "tsyringe"
import { z } from "zod"
import { GetErrorSummaryUseCase } from "@/domain/logs/application/use-cases/get-error-summary"
import { SearchLogsUseCase } from "@/domain/logs/application/use-cases/search-logs"
import { readJsonBody } from "@/infra/http/read-json-body"

type ToolResult = {
  isError?: boolean
  content: { type: "text"; text: string }[]
}

const asResult = (promise: Promise<string>): Promise<ToolResult> =>
  promise
    .then((text) => ({ content: [{ type: "text" as const, text }] }))
    .catch((error: Error) => ({
      isError: true,
      content: [{ type: "text" as const, text: error.message }],
    }))

type SearchInput = Parameters<SearchLogsUseCase["execute"]>[0]
type SummaryInput = Parameters<GetErrorSummaryUseCase["execute"]>[0]

async function searchLogs(input: SearchInput): Promise<string> {
  const { groups, omitted } = await container
    .resolve(SearchLogsUseCase)
    .execute(input)

  if (groups.length === 0) return "No lines found."

  const body = groups
    .map((group) =>
      group.count > 1 ? `[x${group.count}] ${group.example}` : group.example,
    )
    .join("\n")

  return omitted > 0
    ? `${body}\n(... ${omitted} groups omitted by limit)`
    : body
}

async function errorSummary(input: SummaryInput): Promise<string> {
  const { groups } = await container
    .resolve(GetErrorSummaryUseCase)
    .execute(input)

  if (groups.length === 0) return "No errors in the period."

  return groups
    .map(
      (group) =>
        `${group.count}x | first: ${group.first ?? "?"} | last: ${group.last ?? "?"}\n  ${group.example}`,
    )
    .join("\n")
}

const searchInputSchema = {
  source: z.string().optional().describe("log source name"),
  query: z.string().max(200).optional().describe("text to look for"),
  since: z.string().optional().describe("window, e.g. 30m, 2h, 1d"),
  level: z.enum(["debug", "info", "warn", "error", "fatal"]).optional(),
  limit: z.number().int().min(1).max(500).optional(),
}

const summaryInputSchema = {
  source: z.string().optional(),
  since: z.string().optional(),
}

// The SDK's registerTool typings recurse infinitely under moduleResolution
// "node"; the input is validated at runtime by the zod shapes anyway.
type RegisterTool = (
  name: string,
  config: {
    description: string
    inputSchema: unknown
    annotations: { readOnlyHint: boolean }
  },
  handler: (input: never) => Promise<ToolResult>,
) => unknown

function createMcp() {
  const mcp = new McpServer({ name: "oncall-agent-logs", version: "0.0.0" })

  const registerTool = mcp.registerTool.bind(mcp) as unknown as RegisterTool

  registerTool(
    "search_logs",
    {
      description:
        "Searches already-masked log lines (personal data and secrets removed), grouping repeated ones.",
      inputSchema: searchInputSchema,
      annotations: { readOnlyHint: true },
    },
    (input: SearchInput) => asResult(searchLogs(input)),
  )
  registerTool(
    "error_summary",
    {
      description:
        "Summary of the period's errors, grouped, with count and first/last occurrence.",
      inputSchema: summaryInputSchema,
      annotations: { readOnlyHint: true },
    },
    (input: SummaryInput) => asResult(errorSummary(input)),
  )

  return mcp
}

/** Stateless HTTP MCP server (one McpServer per request). */
export function createLogsServer(): Server {
  return createServer(async (request, response) => {
    const url = (request.url ?? "").split("?")[0]

    if (request.method === "GET" && url === "/healthz") {
      response.writeHead(200).end("ok")
      return
    }

    if (url !== "/mcp") {
      response.writeHead(404).end()
      return
    }

    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST" }).end()
      return
    }

    try {
      const body = await readJsonBody(request)
      const mcp = createMcp()
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })

      response.on("close", () => {
        void transport.close()
        void mcp.close()
      })
      await mcp.connect(transport)
      await transport.handleRequest(request, response, body)
    } catch {
      if (!response.headersSent) response.writeHead(400).end()
    }
  })
}
