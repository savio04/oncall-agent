import "reflect-metadata"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { container } from "tsyringe"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SystemClock } from "@/core/clock"
import { createLogsServer } from "@/infra/logs/mcp-server"
import { DirectoryLogSourceCatalog } from "@/infra/logs/directory-log-source-catalog"
import { SystemLogReader } from "@/infra/logs/system-log-reader"

const now = new Date()
const iso = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString()

const logText =
  [
    `${iso(200)} ERROR old: yesterday failure`,
    `${iso(30)} ERROR checkout failed user=ana.silva@example.com cpf=529.982.247-25 order 1`,
    `${iso(20)} ERROR checkout failed user=ana.silva@example.com cpf=529.982.247-25 order 2`,
    `${iso(10)} INFO  payment ok cnpj 11.222.333/0001-81`,
    `${iso(5)} ERROR gateway refused Authorization: Bearer abc123def456ghi789`,
    `${iso(4)} DEBUG db postgres://admin:S3nh4Forte@db:5432/app senha=minhasenha123`,
  ].join("\n") + "\n"

const secrets = [
  "ana.silva@example.com",
  "529.982.247-25",
  "11.222.333/0001-81",
  "abc123def456ghi789",
  "S3nh4Forte",
  "minhasenha123",
]

let directory: string
let server: Server
let client: Client

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-mcp-"))
  writeFileSync(join(directory, "app.log"), logText)
  writeFileSync(
    join(directory, "worker.log"),
    `${iso(3)} ERROR job failed user=bia@example.com\n`,
  )
  container.register("LogReader", { useValue: new SystemLogReader() })
  container.register("Clock", { useValue: new SystemClock() })
  container.register("LogSourceCatalog", {
    useValue: new DirectoryLogSourceCatalog(directory),
  })
  server = createLogsServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))

  const { port } = server.address() as AddressInfo

  client = new Client({ name: "test", version: "0" })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)),
  )
})

afterAll(async () => {
  await client.close()
  await new Promise((resolve) => server.close(resolve))
  rmSync(directory, { recursive: true, force: true })
})

const callTool = async (name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args })

  return {
    isError: result.isError ?? false,
    text: (result.content as { text: string }[])
      .map((item) => item.text)
      .join("\n"),
  }
}

describe("logs-mcp", () => {
  it("exposes only the read tools", async () => {
    const { tools } = await client.listTools()

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "error_summary",
      "list_log_sources",
      "search_logs",
    ])
  })

  it("lists the sources with size and last modification", async () => {
    const result = await callTool("list_log_sources")

    expect(result.text).toMatch(
      /^worker \| size: \d+ bytes \| last modified: /m,
    )
    expect(result.text).toMatch(/^app \| size: /m)
    expect(result.text).not.toContain(directory)
  })

  it("without source, error_summary covers all sources grouped per source", async () => {
    const result = await callTool("error_summary", { since: "1h" })

    expect(result.text).toContain("== app ==")
    expect(result.text).toContain("== worker ==")
    expect(result.text).toContain("job failed user=[EMAIL]")
    expect(result.text).not.toContain("bia@example.com")
  })

  it("a given source is searched alone, without headers", async () => {
    const result = await callTool("search_logs", { source: "worker" })

    expect(result.text).toContain("job failed")
    expect(result.text).not.toContain("==")
  })

  it("no secret or personal data leaves through any tool", async () => {
    const outputs = [
      (await callTool("search_logs", {})).text,
      (await callTool("search_logs", { level: "debug" })).text,
      (await callTool("error_summary", {})).text,
    ].join("\n")

    for (const secret of secrets) expect(outputs).not.toContain(secret)

    expect(outputs).toContain("[EMAIL]")
  })

  it("groups repeated errors and summarizes with count", async () => {
    const result = await callTool("error_summary", {
      source: "app",
      since: "1h",
    })

    expect(result.text).toMatch(/2x .*first/)
    expect(result.text).not.toContain("old") // outside the 1h window
  })

  it("filters by level and text", async () => {
    const result = await callTool("search_logs", {
      source: "app",
      level: "error",
      query: "gateway",
    })

    expect(result.text).toContain("gateway refused")
    expect(result.text).not.toContain("checkout")
  })

  it("text search is not an oracle for masked data", async () => {
    const result = await callTool("search_logs", {
      source: "app",
      query: "ana.silva@example.com",
    })

    expect(result.text).toBe("No lines found.")
  })

  it("returns a clear error for an unknown source, without leaking the path", async () => {
    const result = await callTool("search_logs", { source: "other" })

    expect(result.isError).toBe(true)
    expect(result.text).toContain("app")
    expect(result.text).not.toContain(directory)
  })

  it("answers healthz and refuses other routes", async () => {
    const { port } = server.address() as AddressInfo

    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200)
    expect((await fetch(`http://127.0.0.1:${port}/other`)).status).toBe(404)
    expect((await fetch(`http://127.0.0.1:${port}/mcp`)).status).toBe(405)
  })
})
