/** Error codes of the agent module. Never change an existing string. */
export const agentErrorCodes = {
  invalidTestCommand: "INVALID_TEST_COMMAND",
} as const

/** Stable codes for a refused run (see `CheckBudgetUseCase`). */
export const budgetRefusalReasons = {
  dailyLimitReached: "DAILY_LIMIT_REACHED",
} as const
