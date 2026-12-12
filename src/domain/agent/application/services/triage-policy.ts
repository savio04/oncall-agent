import { Policy } from "./tool-policy"

/** Triage is read-only: reading tools plus the logs MCP, by exact name. */
export const triagePolicy: Policy = {
  tools: ["Read", "Grep", "Glob"],
  allowedTools: [
    "Read",
    "Grep",
    "Glob",
    "mcp__logs__search_logs",
    "mcp__logs__error_summary",
  ],
}
