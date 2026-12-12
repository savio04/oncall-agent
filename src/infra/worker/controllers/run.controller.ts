import { randomUUID } from "node:crypto"
import { realpathSync, statSync } from "node:fs"
import { sep } from "node:path"

import { BaseController } from "@/core/base-controller"
import { fixPolicy } from "@/domain/agent/application/services/fix-policy"
import { triagePolicy } from "@/domain/agent/application/services/triage-policy"
import { Policy } from "@/domain/agent/application/services/tool-policy"

import { AgentLoop } from "@/domain/agent/application/services/agent-loop"

import { FileSessionHistoryStore } from "../session-history-store"
import { createToolRegistry } from "../tools/create-tool-registry"
import { mcpLogsCaller } from "../tools/logs-tools"
import { runSchema } from "../schemas"
import { WorkerOptions } from "../worker-options"
import { sendJson, WorkerContext } from "./context"

/** Fix-mode cwd: WORKSPACES_DIR/<cloneId> by realpath; must be a directory inside WORKSPACES_DIR. */
function workspaceCwd(
  workspacesDirectory: string,
  cloneId: string,
): string | null {
  try {
    const root = realpathSync(workspacesDirectory)
    const cwd = realpathSync(`${root}${sep}${cloneId}`)

    if (!cwd.startsWith(root + sep) || !statSync(cwd).isDirectory()) {
      return null
    }

    return cwd
  } catch {
    return null
  }
}

/** POST /run {mode, prompt, cloneId? (fix), resumeId?}: NDJSON stream of events; run id in the X-Run-Id header. */
export class RunController extends BaseController {
  private readonly fix: Policy | undefined
  private readonly maxConcurrent: number
  private readonly loop: AgentLoop

  constructor(
    private readonly options: WorkerOptions,
    private readonly runs: Map<string, AbortController>,
  ) {
    super()
    this.maxConcurrent = options.maxConcurrent ?? 2
    this.loop = new AgentLoop(
      options.provider,
      new FileSessionHistoryStore(options.dataDir),
      {
        prices: options.prices,
        ...(options.maxTurns ? { maxTurns: options.maxTurns } : {}),
        ...(options.maxOutputTokens
          ? { maxOutputTokens: options.maxOutputTokens }
          : {}),
      },
    )
    // Validated at startup: a dangerous test command takes the worker down
    // instead of silently applying.
    this.fix = options.workspacesDir
      ? fixPolicy(options.testCommand)
      : undefined
  }

  async handle({ response, body }: WorkerContext) {
    const parsed = runSchema.safeParse(body)

    if (!parsed.success) {
      sendJson(response, 400, { error: "invalid body" })
      return
    }

    const input = parsed.data
    let policy: Policy = triagePolicy
    let cwd = this.options.repoPath

    if (input.mode === "fix") {
      const workspace =
        this.fix && this.options.workspacesDir
          ? workspaceCwd(this.options.workspacesDir, input.cloneId)
          : null

      if (!this.fix || !workspace) {
        sendJson(response, 400, {
          error: "invalid workspace or fix mode unavailable",
        })
        return
      }

      policy = this.fix
      cwd = workspace
    }

    if (this.runs.size >= this.maxConcurrent) {
      sendJson(response, 429, { error: "too many concurrent runs" })
      return
    }

    const runId = randomUUID()
    const abort = new AbortController()
    this.runs.set(runId, abort)
    // Client left mid-run: stop the loop (avoids a run spending API for nobody).
    response.on("close", () => abort.abort())
    response.writeHead(200, {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
      "X-Run-Id": runId,
    })
    response.flushHeaders()

    try {
      const registry = createToolRegistry({
        policy,
        root: cwd,
        callLogsTool: mcpLogsCaller(
          this.options.logsMcpUrl ?? "http://logs-mcp:8081/mcp",
        ),
        ...(this.options.testTimeoutMs
          ? { testTimeoutMs: this.options.testTimeoutMs }
          : {}),
      })

      for await (const event of this.loop.run({
        mode: input.mode,
        prompt: input.prompt,
        registry,
        ...(input.mode === "triage" && input.resumeId
          ? { resumeId: input.resumeId }
          : {}),
        persist: input.mode === "triage",
        maxBudgetUsd: Math.min(
          this.options.maxBudgetUsd,
          input.maxBudgetUsd ?? this.options.maxBudgetUsd,
        ),
        timeoutMs: this.options.timeoutMs,
        signal: abort.signal,
      })) {
        if (!response.writableEnded) {
          response.write(JSON.stringify(event) + "\n")
        }
      }
    } finally {
      this.runs.delete(runId)

      if (!response.writableEnded) {
        response.end()
      }
    }
  }
}
