import { LlmProvider } from "@/domain/agent/application/gateways/llm-provider"
import { LlmPrices } from "@/domain/agent/application/services/agent-loop"

export interface WorkerOptions {
  /** Repository read by triage; the caller does NOT choose the directory. */
  repoPath: string
  /** The model API (OpenAI or Anthropic adapter, or a fake in tests). */
  provider: LlmProvider
  /** USD per million tokens; the budget guards depend on them. */
  prices: LlmPrices
  /** Where session histories live (`<dataDir>/sessions`). */
  dataDir: string
  logsMcpUrl?: string
  maxBudgetUsd: number
  timeoutMs: number
  maxConcurrent?: number
  maxTurns?: number
  maxOutputTokens?: number
  /** Folder of the fix workspaces; without it, mode "fix" answers 400. */
  workspacesDir?: string
  /** Test command allowed to the agent in fix mode (see fix-policy.ts). */
  testCommand?: string
  testTimeoutMs?: number
}
