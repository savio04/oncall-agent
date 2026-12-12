/** Cross-module error codes. Never change an existing string. */
export const errorCodes = {
  invalidConfiguration: "INVALID_CONFIGURATION",
  missingConfiguration: "MISSING_CONFIGURATION",
  invalidWindow: "INVALID_WINDOW",
  invalidSource: "INVALID_SOURCE",
  sourceUnreadable: "SOURCE_UNREADABLE",
  noLogSources: "NO_LOG_SOURCES",
} as const

export type AgentMode = "triage" | "fix"
