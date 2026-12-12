import { inject, injectable } from "tsyringe"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type { LogSourceCatalog } from "../gateways/log-source-catalog"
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

export interface GetErrorSummaryUseCaseResponse {
  groups: ErrorSummaryGroup[]
  /** Only in an all-sources run: groups per source (top-level groups are then empty). */
  sources?: {
    source: string
    unreadable: boolean
    groups: ErrorSummaryGroup[]
  }[]
  omittedSources?: number
}

function summarize(input: string[]): ErrorSummaryGroup[] {
  const lines = filterLevel(input, "error")

  return dedup(lines)
    .sort((a, b) => b.count - a.count)
    .slice(0, 20)
    .map((group) => ({
      count: group.count,
      first: lineTimestamp(lines[group.firstLine] ?? "")?.toISOString() ?? null,
      last: lineTimestamp(lines[group.lastLine] ?? "")?.toISOString() ?? null,
      example: group.example,
    }))
}

@injectable()
export class GetErrorSummaryUseCase {
  constructor(
    @inject("LogReader") private readonly reader: LogReader,
    @inject("Clock") private readonly clock: Clock,
    @inject("LogSourceCatalog") private readonly catalog: LogSourceCatalog,
  ) {}

  async execute(
    request: GetErrorSummaryUseCaseRequest,
  ): Promise<GetErrorSummaryUseCaseResponse> {
    const loaded = await loadMaskedLines({
      reader: this.reader,
      clock: this.clock,
      catalog: this.catalog,
      source: request.source,
      since: request.since,
    })

    if (loaded.single) return { groups: summarize(loaded.sources[0]!.lines) }

    return {
      groups: [],
      sources: loaded.sources.map((item) => ({
        source: item.name,
        unreadable: item.unreadable,
        groups: summarize(item.lines),
      })),
      omittedSources: loaded.omittedSources,
    }
  }
}
