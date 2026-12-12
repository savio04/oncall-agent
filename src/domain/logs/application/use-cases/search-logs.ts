import { inject, injectable } from "tsyringe"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type { LogSourceCatalog } from "../gateways/log-source-catalog"
import { loadMaskedLines } from "../services/load-masked-lines"
import { dedup, filterLevel, sample, type Level } from "../services/reduce"

export interface SearchLogsUseCaseRequest {
  source?: string
  query?: string
  since?: string
  level?: Level
  limit?: number
}

export interface SearchGroups {
  groups: { count: number; example: string }[]
  omitted: number
}

export interface SearchLogsUseCaseResponse extends SearchGroups {
  /** Only in an all-sources run: results per source (top-level groups are then empty). */
  sources?: (SearchGroups & { source: string; unreadable: boolean })[]
  omittedSources?: number
}

@injectable()
export class SearchLogsUseCase {
  constructor(
    @inject("LogReader") private readonly reader: LogReader,
    @inject("Clock") private readonly clock: Clock,
    @inject("LogSourceCatalog") private readonly catalog: LogSourceCatalog,
  ) {}

  async execute(
    request: SearchLogsUseCaseRequest,
  ): Promise<SearchLogsUseCaseResponse> {
    const loaded = await loadMaskedLines({
      reader: this.reader,
      clock: this.clock,
      catalog: this.catalog,
      source: request.source,
      since: request.since,
    })
    const limit = Math.min(request.limit ?? 100, 500)
    const query = request.query?.toLowerCase()

    // lines are already masked here: filters never see raw text
    const search = (input: string[]): SearchGroups => {
      let lines = input

      if (request.level) lines = filterLevel(lines, request.level)
      if (query) lines = lines.filter((l) => l.toLowerCase().includes(query))

      const { items, omitted } = sample(dedup(lines), limit)

      return {
        groups: items.map((g) => ({ count: g.count, example: g.example })),
        omitted,
      }
    }

    if (loaded.single) return search(loaded.sources[0]!.lines)

    return {
      groups: [],
      omitted: 0,
      sources: loaded.sources.map((item) => ({
        source: item.name,
        unreadable: item.unreadable,
        ...search(item.lines),
      })),
      omittedSources: loaded.omittedSources,
    }
  }
}
