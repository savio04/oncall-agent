import { LogSource } from "../../enterprise/entities/log-source"

export interface ReadLogsOptions {
  maxLines?: number
  /** Window such as "30m", "2h", "1d". */
  since?: string
  maxBytes?: number
}

/** Port that reads RAW (unmasked) lines from a source. Read-only. */
export abstract class LogReader {
  abstract read(source: LogSource, options?: ReadLogsOptions): Promise<string[]>
}
