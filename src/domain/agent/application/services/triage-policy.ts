import { Policy } from "./tool-policy"

/** Triage is read-only: reading tools plus the logs tools. */
export const triagePolicy: Policy = {
  tools: [
    "read_file",
    "grep",
    "glob",
    "list_log_sources",
    "search_logs",
    "error_summary",
  ],
}
