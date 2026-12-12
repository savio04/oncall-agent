import { errorCodes } from "@/core/constants"
import { AppError } from "@/core/errors/app-error"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type {
  CatalogEntry,
  LogSourceCatalog,
} from "../gateways/log-source-catalog"
import { mask } from "./mask"
import { parseWindowMs } from "./parse-window"
import { filterSince } from "./reduce"

export const maxSourcesPerQuery = 20
const maxAvailableNames = 50

interface LoadMaskedLinesParams {
  reader: LogReader
  clock: Clock
  catalog: LogSourceCatalog
  source?: string
  since?: string
}

export interface SourceLines {
  name: string
  /** Masked (and window-filtered) lines; empty when unreadable. */
  lines: string[]
  unreadable: boolean
}

export interface LoadedLines {
  sources: SourceLines[]
  /** Sources left out of an all-sources run by the cap. */
  omittedSources: number
  /** True when one source was targeted (given or the only one). */
  single: boolean
}

const byRecency = (a: CatalogEntry, b: CatalogEntry) =>
  (b.modifiedAt?.getTime() ?? 0) - (a.modifiedAt?.getTime() ?? 0)

/**
 * Single gateway of logs to the agent. Everything passes through mask() BEFORE
 * any filter, so text search can never work as an oracle ("is e-mail X in the
 * logs?"). Same in the multi-source path: each source is masked on its own.
 */
export async function loadMaskedLines({
  reader,
  clock,
  catalog,
  source,
  since,
}: LoadMaskedLinesParams): Promise<LoadedLines> {
  const entries = await catalog.list()

  if (entries.length === 0) {
    throw new AppError(
      "No log sources found (is the logs folder empty? it needs *.log files)",
      errorCodes.noLogSources,
    )
  }

  let chosen: CatalogEntry[]
  let omittedSources = 0
  let single = true

  if (source !== undefined) {
    const entry = entries.find((item) => item.name === source)

    if (!entry) {
      const available = entries.map((item) => item.name)

      throw new AppError(
        `Unknown source '${source}'. Available: ${available.slice(0, maxAvailableNames).join(", ")}`,
        errorCodes.invalidSource,
        { available: available.slice(0, maxAvailableNames) },
      )
    }

    chosen = [entry]
  } else if (entries.length === 1) {
    chosen = entries
  } else {
    const sorted = [...entries].sort(byRecency)

    chosen = sorted.slice(0, maxSourcesPerQuery)
    omittedSources = sorted.length - chosen.length
    single = false
  }

  const cutoff = since
    ? new Date(clock.now().getTime() - parseWindowMs(since))
    : undefined

  const sources: SourceLines[] = []

  for (const entry of chosen) {
    let raw: string[]

    try {
      raw = await reader.read(entry.source, since ? { since } : {})
    } catch {
      if (single) {
        throw new AppError(
          `Could not read source '${entry.name}'`,
          errorCodes.sourceUnreadable,
          { source: entry.name },
        )
      }

      sources.push({ name: entry.name, lines: [], unreadable: true })
      continue
    }

    // mask over the whole text (catches multi-line blocks such as private keys)
    const masked = mask(raw.join("\n")).split("\n")

    sources.push({
      name: entry.name,
      lines: cutoff ? filterSince(masked, cutoff) : masked,
      unreadable: false,
    })
  }

  return { sources, omittedSources, single }
}
