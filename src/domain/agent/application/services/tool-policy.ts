export const toolNames = [
  "read_file",
  "grep",
  "glob",
  "list_log_sources",
  "search_logs",
  "error_summary",
  "edit_file",
  "write_file",
  "run_tests",
] as const

export type ToolName = (typeof toolNames)[number]

/** Which tools a run may use; decided by the worker from the run mode. */
export interface Policy {
  tools: readonly ToolName[]
  /** `run_tests` only: the exact command to execute (program + arguments, no shell). */
  testCommand?: string[]
}
