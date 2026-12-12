import { inject, injectable } from "tsyringe"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type { LogSource } from "../../enterprise/entities/log-source"
import { loadMaskedLines } from "../services/load-masked-lines"
import { dedup, filterLevel, sample, type Level } from "../services/reduce"

export interface SearchLogsUseCaseRequest {
  source?: string
  query?: string
  since?: string
  level?: Level
  limit?: number
}

export interface SearchLogsUseCaseResponse {
  groups: { count: number; example: string }[]
  omitted: number
}

@injectable()
export class SearchLogsUseCase {
  constructor(
    @inject("LogReader") private readonly reader: LogReader,
    @inject("Clock") private readonly clock: Clock,
    @inject("LogSources") private readonly sources: Record<string, LogSource>,
  ) {}

  async execute(
    request: SearchLogsUseCaseRequest,
  ): Promise<SearchLogsUseCaseResponse> {
    let lines = await loadMaskedLines({
      reader: this.reader,
      clock: this.clock,
      sources: this.sources,
      source: request.source,
      since: request.since,
    })

    if (request.level) lines = filterLevel(lines, request.level)

    if (request.query) {
      const query = request.query.toLowerCase()

      lines = lines.filter((line) => line.toLowerCase().includes(query))
    }

    const limit = Math.min(request.limit ?? 100, 500)
    const { items, omitted } = sample(dedup(lines), limit)

    return {
      groups: items.map((group) => ({
        count: group.count,
        example: group.example,
      })),
      omitted,
    }
  }
}
