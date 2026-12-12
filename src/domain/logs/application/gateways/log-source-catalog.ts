import type { LogSource } from "../../enterprise/entities/log-source"

export interface CatalogEntry {
  name: string
  source: LogSource
  sizeBytes?: number
  modifiedAt?: Date
}

/** Port that lists the log sources available right now (re-evaluated on every call). */
export abstract class LogSourceCatalog {
  abstract list(): Promise<CatalogEntry[]>
}
