import "reflect-metadata"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { container } from "tsyringe"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { SystemClock } from "@/core/clock"
import { AgentEvent } from "@/domain/agent/application/gateways/agent-gateway"
import { createLogsServer } from "@/infra/logs/mcp-server"
import { StaticLogSourceCatalog } from "@/infra/logs/static-log-source-catalog"
import { SystemLogReader } from "@/infra/logs/system-log-reader"
import { AnthropicProvider } from "@/infra/worker/providers/anthropic-provider"
import { OpenAiProvider } from "@/infra/worker/providers/openai-provider"
import { createWorkerServer } from "@/infra/worker/server"

import {
  anthropicReply,
  openAiReply,
  startFakeLlmServer,
} from "../helpers/fake-llm-server"

// Real worker + real providers (plain fetch) against a fake model API, real
// logs-mcp and real file tools. No network: everything is on 127.0.0.1.
const key = "sk-test-KEY-never-leave-the-header"
const secretEmail = "ana.silva@example.com"
let directory: string
let logsServer: Server
let logsUrl: string

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-llm-worker-"))
  mkdirSync(join(directory, "repo"))
  writeFileSync(join(directory, "repo", "app.ts"), "throw new Error('boom')\n")
  writeFileSync(
    join(directory, "app.log"),
    `${new Date().toISOString()} ERROR checkout failed user=${secretEmail}\n`,
  )
  container.register("LogReader", { useValue: new SystemLogReader() })
  container.register("Clock", { useValue: new SystemClock() })
  container.register("LogSourceCatalog", {
    useValue: new StaticLogSourceCatalog({
      app: { type: "file", path: join(directory, "app.log") },
    }),
  })
  logsServer = createLogsServer()
  await new Promise<void>((resolve) =>
    logsServer.listen(0, "127.0.0.1", resolve),
  )
  logsUrl = `http://127.0.0.1:${(logsServer.address() as AddressInfo).port}/mcp`
})

afterAll(async () => {
  await new Promise((resolve) => logsServer.close(resolve))
  rmSync(directory, { recursive: true, force: true })
})

async function runTriage(provider: OpenAiProvider | AnthropicProvider) {
  const worker = createWorkerServer({
    repoPath: join(directory, "repo"),
    provider,
    prices: { inputPerMtokUsd: 2, outputPerMtokUsd: 10 },
    dataDir: join(directory, "data"),
    logsMcpUrl: logsUrl,
    maxBudgetUsd: 1,
    timeoutMs: 20_000,
  })
  await new Promise<void>((resolve) => worker.listen(0, "127.0.0.1", resolve))

  try {
    const response = await fetch(
      `http://127.0.0.1:${(worker.address() as AddressInfo).port}/run`,
      {
        method: "POST",
        body: JSON.stringify({ mode: "triage", prompt: "why checkout 500?" }),
      },
    )

    return (await response.text())
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as AgentEvent)
  } finally {
    await new Promise((resolve) => {
      worker.closeAllConnections()
      worker.close(resolve)
    })
  }
}

describe("worker with real providers against a fake model API", () => {
  it("OpenAI: tool_calls -> logs through MCP (masked) and files -> answer; cost from usage x prices", async () => {
    const api = await startFakeLlmServer((_request, index) => {
      if (index === 0) {
        return openAiReply(
          {
            content: null,
            tool_calls: [
              {
                id: "a",
                type: "function",
                function: { name: "error_summary", arguments: "{}" },
              },
              {
                id: "b",
                type: "function",
                function: {
                  name: "read_file",
                  arguments: '{"path":"app.ts"}',
                },
              },
              {
                id: "c",
                type: "function",
                function: { name: "write_file", arguments: "{}" },
              },
            ],
          },
          "tool_calls",
        )
      }

      return openAiReply({ content: "It is the boom in app.ts." })
    })

    try {
      const events = await runTriage(
        new OpenAiProvider({ apiKey: key, model: "m", baseUrl: api.url }),
      )
      const result = events.at(-1) as Extract<AgentEvent, { kind: "result" }>
      const second = JSON.stringify(api.requests[1]!.body)

      expect(result).toMatchObject({
        ok: true,
        text: "It is the boom in app.ts.",
        denials: ["write_file"],
      })
      expect(result.costUsd).toBeCloseTo((200 * 2 + 100 * 10) / 1e6, 9)
      expect(second).toContain("checkout failed")
      expect(second).not.toContain(secretEmail) // masked by logs-mcp
      expect(second).toContain("throw new Error")
      expect(second).toContain("tool not available")
      expect(
        api.requests.every((request) => !request.rawBody.includes(key)),
      ).toBe(true)
    } finally {
      await api.close()
    }
  })

  it("Anthropic: tool_use -> tool_result -> answer", async () => {
    const api = await startFakeLlmServer((_request, index) =>
      index === 0
        ? anthropicReply(
            [
              { type: "text", text: "checking" },
              {
                type: "tool_use",
                id: "t1",
                name: "search_logs",
                input: { query: "checkout" },
              },
            ],
            "tool_use",
          )
        : anthropicReply([{ type: "text", text: "Found it." }]),
    )

    try {
      const events = await runTriage(
        new AnthropicProvider({ apiKey: key, model: "m", baseUrl: api.url }),
      )
      const second = api.requests[1]!.body as {
        messages: {
          role: string
          content: { type?: string; content?: string }[]
        }[]
      }
      const toolResult = second.messages.at(-1)!.content[0]!

      expect(events.map((event) => event.kind)).toEqual([
        "init",
        "text",
        "tool",
        "text",
        "result",
      ])
      expect(events.at(-1)).toMatchObject({ ok: true, text: "Found it." })
      expect(toolResult.type).toBe("tool_result")
      expect(toolResult.content).toContain("checkout failed")
      expect(toolResult.content).not.toContain(secretEmail)
      expect(api.requests[0]!.headers["x-api-key"]).toBe(key)
    } finally {
      await api.close()
    }
  })

  it("an auth failure from the API ends the run with LLM_AUTH_FAILED, without the key", async () => {
    const api = await startFakeLlmServer(() => ({
      status: 401,
      body: { error: { message: `Incorrect API key provided: ${key}` } },
    }))

    try {
      const events = await runTriage(
        new OpenAiProvider({ apiKey: key, model: "m", baseUrl: api.url }),
      )

      expect(events.at(-1)).toMatchObject({
        ok: false,
        error: "LLM_AUTH_FAILED",
      })
      expect(JSON.stringify(events)).not.toContain(key)
    } finally {
      await api.close()
    }
  })
})
