/** Which Claude tools a run may use; decided by the worker from the run mode. */
export interface Policy {
  /** Native tools available (`--tools`). */
  tools: string[]
  /** Tools allowed without asking (`--allowedTools`); MCP only by exact name. */
  allowedTools: string[]
  /** Rules always denied (`--disallowedTools`), even if the rest allows them. */
  disallowedTools?: string[]
}
