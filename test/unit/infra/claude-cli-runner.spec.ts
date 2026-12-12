import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

import { AgentEvent } from "@/domain/agent/application/gateways/agent-gateway"
import { triagePolicy } from "@/domain/agent/application/services/triage-policy"
import {
  buildArgs,
  parseLine,
  runClaude,
  RunOptions,
} from "@/infra/worker/claude-cli-runner"

const base: RunOptions = {
  prompt: "hi",
  policy: triagePolicy,
  cwd: ".",
  maxBudgetUsd: 0.5,
  timeoutMs: 5000,
}
const valueOf = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

describe("buildArgs (triage)", () => {
  const args = buildArgs({ ...base, logsMcpUrl: "http://logs-mcp:8081/mcp" })

  it("only reading tools and the logs MCP allowed by exact name", () => {
    expect(valueOf(args, "--tools")).toBe("Read,Grep,Glob")
    expect(valueOf(args, "--allowedTools")).toBe(
      "Read,Grep,Glob,mcp__logs__search_logs,mcp__logs__error_summary",
    )
  })

  it("never skips permissions and isolates settings, skills and external MCP", () => {
    expect(args).not.toContain("--dangerously-skip-permissions")
    expect(args).toContain("--strict-mcp-config")
    expect(args).toContain("--disable-slash-commands")
    expect(valueOf(args, "--setting-sources")).toBe("")
    expect(valueOf(args, "--max-budget-usd")).toBe("0.5")
  })

  it("points the logs MCP over HTTP and omits --mcp-config without a URL", () => {
    expect(JSON.parse(valueOf(args, "--mcp-config")!)).toEqual({
      mcpServers: { logs: { type: "http", url: "http://logs-mcp:8081/mcp" } },
    })
    expect(buildArgs(base)).not.toContain("--mcp-config")
  })

  it("creates a new session with --session-id and resumes with --resume", () => {
    expect(args).toContain("--session-id")
    expect(args).not.toContain("--resume")

    const resumed = buildArgs({ ...base, resumeId: "abc" })

    expect(valueOf(resumed, "--resume")).toBe("abc")
    expect(resumed).not.toContain("--session-id")
  })

  it("the prompt does not go in the arguments", () => {
    expect(
      buildArgs({ ...base, prompt: "--dangerously-skip-permissions" }),
    ).not.toContain("--dangerously-skip-permissions")
  })
})

describe("buildArgs (disallowedTools)", () => {
  it("passes --disallowedTools only when the policy defines it", () => {
    expect(buildArgs(base)).not.toContain("--disallowedTools")

    const policy = {
      ...base.policy,
      disallowedTools: ["Edit(.git/**)", "Write(.git/**)"],
    }

    expect(valueOf(buildArgs({ ...base, policy }), "--disallowedTools")).toBe(
      "Edit(.git/**),Write(.git/**)",
    )
  })
})

describe("parseLine", () => {
  it("reads init, text, tool use and result", () => {
    expect(
      parseLine(
        JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }),
      ),
    ).toEqual([{ kind: "init", sessionId: "s1" }])
    expect(
      parseLine(
        JSON.stringify({
          type: "assistant",
          message: {
            content: [
              { type: "tool_use", name: "Read" },
              { type: "text", text: "hello" },
            ],
          },
        }),
      ),
    ).toEqual([
      { kind: "tool", name: "Read" },
      { kind: "text", text: "hello" },
    ])
    expect(
      parseLine(
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: false,
          result: "done",
          session_id: "s1",
          total_cost_usd: 0.01,
          permission_denials: [{ tool_name: "Bash" }],
        }),
      ),
    ).toEqual([
      {
        kind: "result",
        ok: true,
        text: "done",
        sessionId: "s1",
        costUsd: 0.01,
        denials: ["Bash"],
      },
    ])
  })

  it("marks an error result as failure and keeps the reason", () => {
    const [result] = parseLine(
      JSON.stringify({
        type: "result",
        subtype: "error_max_budget_usd",
        is_error: true,
        session_id: "s1",
      }),
    )

    expect(result).toMatchObject({
      kind: "result",
      ok: false,
      error: "error_max_budget_usd",
    })
  })

  it("budget overrun (real claude format) becomes a failure with the reason and cost", () => {
    const [result] = parseLine(
      JSON.stringify({
        type: "result",
        subtype: "error_max_budget_usd",
        is_error: true,
        terminal_reason: "budget_exhausted",
        total_cost_usd: 0.00040792,
        session_id: "s1",
        errors: ["Reached maximum budget ($0.0001)"],
        permission_denials: [],
      }),
    )

    expect(result).toMatchObject({
      kind: "result",
      ok: false,
      error: "error_max_budget_usd",
      costUsd: 0.00040792,
    })
  })

  it("ignores garbage and irrelevant events", () => {
    expect(parseLine("not json")).toEqual([])
    expect(parseLine(JSON.stringify({ type: "rate_limit_event" }))).toEqual([])
    expect(parseLine(JSON.stringify({ type: "user", message: {} }))).toEqual([])
  })
})

// Fake process in place of `claude`, to test the real spawn.
const directory = mkdtempSync(join(tmpdir(), "oncall-runner-"))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

function fake(name: string, body: string): string {
  const path = join(directory, name)
  writeFileSync(path, `#!/usr/bin/env node\n${body}`)
  chmodSync(path, 0o755)

  return path
}

const collect = async (options: RunOptions) => {
  const events: AgentEvent[] = []

  for await (const event of runClaude(options)) {
    events.push(event)
  }

  return events
}

describe("runClaude", () => {
  it("sends the prompt through stdin, delivers the events and does not inherit host secrets", async () => {
    process.env.HOST_SECRET = "must-not-leak"
    const bin = fake(
      "ok.mjs",
      `
      let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
        const p=(o)=>console.log(JSON.stringify(o));
        p({type:"system",subtype:"init",session_id:"s9"});
        p({type:"assistant",message:{content:[{type:"text",text:"prompt="+s+" secret="+(process.env.HOST_SECRET??"absent")}]}});
        p({type:"result",subtype:"success",is_error:false,result:"ok",session_id:"s9",total_cost_usd:0.002,permission_denials:[]});
      });`,
    )
    const events = await collect({
      ...base,
      prompt: "what is the error?",
      claudeBin: bin,
    })
    delete process.env.HOST_SECRET

    expect(events.map((event) => event.kind)).toEqual([
      "init",
      "text",
      "result",
    ])
    expect(events[1]).toMatchObject({
      text: "prompt=what is the error? secret=absent",
    })
    expect(events[2]).toMatchObject({
      ok: true,
      sessionId: "s9",
      costUsd: 0.002,
    })
  })

  it("kills the process on timeout and returns a failure result", async () => {
    const bin = fake("slow.mjs", `setTimeout(()=>{}, 60000);`)
    const start = Date.now()
    const events = await collect({ ...base, claudeBin: bin, timeoutMs: 200 })

    expect(Date.now() - start).toBeLessThan(5000)
    expect(events.at(-1)).toMatchObject({
      kind: "result",
      ok: false,
      error: "timeout",
    })
  })

  it("cancels through an AbortSignal", async () => {
    const bin = fake("slow2.mjs", `setTimeout(()=>{}, 60000);`)
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 100)
    const events = await collect({
      ...base,
      claudeBin: bin,
      signal: abort.signal,
    })

    expect(events.at(-1)).toMatchObject({ ok: false, error: "cancelled" })
  })

  it("with no result and a non-zero exit code, returns a failure with the stderr", async () => {
    const bin = fake(
      "fail.mjs",
      `console.error("Invalid API key"); process.exit(1);`,
    )
    const events = await collect({ ...base, claudeBin: bin })

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ kind: "result", ok: false })
    expect((events[0] as { error: string }).error).toContain("Invalid API key")
  })

  it("fails clearly if the binary does not exist", async () => {
    const events = await collect({
      ...base,
      claudeBin: join(directory, "does-not-exist"),
    })

    expect(events.at(-1)).toMatchObject({ kind: "result", ok: false })
  })
})
