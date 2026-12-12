import { errorCodes } from "@/core/constants"
import { AppError } from "@/core/errors/app-error"
import type { Clock } from "@/core/clock"
import type { LogReader } from "../gateways/log-reader"
import type { LogSource } from "../../enterprise/entities/log-source"
import { mask } from "./mask"
import { parseWindowMs } from "./parse-window"
import { filterSince } from "./reduce"

interface LoadMaskedLinesParams {
  reader: LogReader
  clock: Clock
  sources: Record<string, LogSource>
  source?: string
  since?: string
}

/**
 * Single gateway of logs to the agent. Everything passes through mask() BEFORE
 * any filter, so text search can never work as an oracle ("is e-mail X in the
 * logs?").
 */
export async function loadMaskedLines({
  reader,
  clock,
  sources,
  source,
  since,
}: LoadMaskedLinesParams): Promise<string[]> {
  const names = Object.keys(sources)
  const chosen = source ?? (names.length === 1 ? names[0] : undefined)
  const logSource = chosen ? sources[chosen] : undefined

  if (!logSource) {
    throw new AppError(
      `Provide a valid source: ${names.join(", ") || "(none configured)"}`,
      errorCodes.invalidSource,
      { available: names },
    )
  }

  let lines: string[]

  try {
    lines = await reader.read(logSource, since ? { since } : {})
  } catch {
    throw new AppError(
      `Could not read source '${chosen}'`,
      errorCodes.sourceUnreadable,
      { source: chosen },
    )
  }

  // mask over the whole text (catches multi-line blocks such as private keys)
  const masked = mask(lines.join("\n")).split("\n")

  return since
    ? filterSince(
        masked,
        new Date(clock.now().getTime() - parseWindowMs(since)),
      )
    : masked
}
