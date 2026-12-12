/** Error codes of the agent module. Never change an existing string. */
export const agentErrorCodes = {
  invalidTestCommand: "INVALID_TEST_COMMAND",
  llmAuthFailed: "LLM_AUTH_FAILED",
  llmRateLimited: "LLM_RATE_LIMITED",
  llmUnavailable: "LLM_UNAVAILABLE",
  llmRequestRejected: "LLM_REQUEST_REJECTED",
  llmBadResponse: "LLM_BAD_RESPONSE",
  toolPathDenied: "TOOL_PATH_DENIED",
  toolInvalidInput: "TOOL_INVALID_INPUT",
  toolFailed: "TOOL_FAILED",
  invalidSessionId: "INVALID_SESSION_ID",
} as const

/** Stable codes for a refused run (see `CheckBudgetUseCase`). */
export const budgetRefusalReasons = {
  dailyLimitReached: "DAILY_LIMIT_REACHED",
} as const

/** `error` values of a failed run result (besides the `LLM_*` codes). */
export const runErrors = {
  maxBudget: "error_max_budget_usd",
  maxTurns: "error_max_turns",
  timeout: "timeout",
  cancelled: "cancelled",
  internal: "error_internal",
} as const
