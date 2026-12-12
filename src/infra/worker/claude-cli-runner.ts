import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { createInterface } from "node:readline"

import { AgentEvent } from "@/domain/agent/application/gateways/agent-gateway"
import { Policy } from "@/domain/agent/application/services/tool-policy"

export interface RunOptions {
  prompt: string
  policy: Policy
  cwd: string
  /** When given, resumes that session; otherwise creates a new one. */
  resumeId?: string
  maxBudgetUsd: number
  timeoutMs: number
  logsMcpUrl?: string
  model?: string
  apiKey?: string
  claudeBin?: string
  /** Process environment; default: only PATH, HOME and the key (nothing inherited from the host). */
  env?: Record<string, string>
  signal?: AbortSignal
}

/**
 * Isolation flags: no user settings, no skills, only the given MCP.
 * Never uses --dangerously-skip-permissions.
 */
export function buildArgs(options: RunOptions): string[] {
  const args = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    options.policy.tools.join(","),
    "--allowedTools",
    options.policy.allowedTools.join(","),
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--disable-slash-commands",
    "--max-budget-usd",
    String(options.maxBudgetUsd),
  ]

  if (options.policy.disallowedTools?.length) {
    args.push("--disallowedTools", options.policy.disallowedTools.join(","))
  }

  if (options.logsMcpUrl) {
    args.push(
      "--mcp-config",
      JSON.stringify({
        mcpServers: { logs: { type: "http", url: options.logsMcpUrl } },
      }),
    )
  }

  if (options.model) {
    args.push("--model", options.model)
  }

  if (options.resumeId) {
    args.push("--resume", options.resumeId)
  } else {
    args.push("--session-id", randomUUID())
  }

  return args
}

type Line = Record<string, unknown>

/** Converts a stream-json line into events; ignores what the bot does not need. */
export function parseLine(line: string): AgentEvent[] {
  let data: Line

  try {
    data = JSON.parse(line) as Line
  } catch {
    return []
  }

  if (
    data.type === "system" &&
    data.subtype === "init" &&
    typeof data.session_id === "string"
  ) {
    return [{ kind: "init", sessionId: data.session_id }]
  }

  if (data.type === "assistant") {
    const content =
      (data.message as { content?: Line[] } | undefined)?.content ?? []
    const events: AgentEvent[] = []

    for (const part of content) {
      if (
        part.type === "text" &&
        typeof part.text === "string" &&
        part.text.trim()
      ) {
        events.push({ kind: "text", text: part.text })
      }

      if (part.type === "tool_use" && typeof part.name === "string") {
        events.push({ kind: "tool", name: part.name })
      }
    }

    return events
  }

  if (data.type === "result") {
    const denials = ((data.permission_denials as Line[] | undefined) ?? []).map(
      (denial) => String(denial.tool_name ?? "?"),
    )
    const ok = data.is_error !== true && data.subtype === "success"

    return [
      {
        kind: "result",
        ok,
        text: typeof data.result === "string" ? data.result : "",
        sessionId: typeof data.session_id === "string" ? data.session_id : null,
        costUsd:
          typeof data.total_cost_usd === "number" ? data.total_cost_usd : 0,
        denials,
        ...(ok ? {} : { error: String(data.subtype ?? "error") }),
      },
    ]
  }

  return []
}

export async function* runClaude(
  options: RunOptions,
): AsyncGenerator<AgentEvent> {
  const env = options.env ?? {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: process.env.HOME ?? "/tmp",
    ...(options.apiKey ? { ANTHROPIC_API_KEY: options.apiKey } : {}),
  }
  const child = spawn(options.claudeBin ?? "claude", buildArgs(options), {
    cwd: options.cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  })

  let reason: "timeout" | "cancelled" | null = null
  const kill = (why: "timeout" | "cancelled") => {
    reason ??= why
    child.kill("SIGKILL")
  }
  const timer = setTimeout(() => kill("timeout"), options.timeoutMs)
  const onAbort = () => kill("cancelled")

  if (options.signal?.aborted) {
    onAbort()
  } else {
    options.signal?.addEventListener("abort", onAbort, { once: true })
  }

  let stderr = ""
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-2000)
  })
  const exited = new Promise<number | null>((resolve) =>
    child.on("close", (code) => resolve(code)),
  )
  child.on("error", (error) => {
    stderr += String(error)
  })

  // The prompt goes through stdin: avoids size limits and argument injection.
  child.stdin.on("error", () => {})
  child.stdin.end(options.prompt)

  let hadResult = false

  try {
    for await (const line of createInterface({ input: child.stdout })) {
      for (const event of parseLine(line)) {
        if (event.kind === "result") {
          hadResult = true
        }

        yield event
      }
    }

    const code = await exited

    if (!hadResult) {
      yield {
        kind: "result",
        ok: false,
        text: "",
        sessionId: null,
        costUsd: 0,
        denials: [],
        error:
          reason ??
          `unexpected exit (code ${code}): ${stderr.trim().slice(-300)}`,
      }
    }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener("abort", onAbort)

    if (child.exitCode === null) {
      child.kill("SIGKILL")
    }
  }
}
