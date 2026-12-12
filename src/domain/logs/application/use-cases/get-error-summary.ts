import { inject, injectable } from "tsyringe"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type { LogSource } from "../../enterprise/entities/log-source"
import { loadMaskedLines } from "../services/load-masked-lines"
import { dedup, filterLevel, lineTimestamp } from "../services/reduce"

export interface GetErrorSummaryUseCaseRequest {
  source?: string
  since?: string
}

export interface ErrorSummaryGroup {
  count: number
  /** ISO timestamp, or null when the line has no date */
  first: string | null
  last: string | null
  example: string
}

@injectable()
export class GetErrorSummaryUseCase {
  constructor(
    @inject("LogReader") private readonly reader: LogReader,
    @inject("Clock") private readonly clock: Clock,
    @inject("LogSources") private readonly sources: Record<string, LogSource>,
  ) {}

  async execute(
    request: GetErrorSummaryUseCaseRequest,
  ): Promise<{ groups: ErrorSummaryGroup[] }> {
    const lines = filterLevel(
      await loadMaskedLines({
        reader: this.reader,
        clock: this.clock,
        sources: this.sources,
        source: request.source,
        since: request.since,
      }),
      "error",
    )

    const groups = dedup(lines)
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)
      .map((group) => ({
        count: group.count,
        first:
          lineTimestamp(lines[group.firstLine] ?? "")?.toISOString() ?? null,
        last: lineTimestamp(lines[group.lastLine] ?? "")?.toISOString() ?? null,
        example: group.example,
      }))

    return { groups }
  }
}
