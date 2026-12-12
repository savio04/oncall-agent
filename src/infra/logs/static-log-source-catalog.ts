import type {
  CatalogEntry,
  LogSourceCatalog,
} from "@/domain/logs/application/gateways/log-source-catalog"
import type { LogSource } from "@/domain/logs/enterprise/entities/log-source"

/** Sources configured explicitly (LOG_SOURCES): journalctl, docker or a single file. */
export class StaticLogSourceCatalog implements LogSourceCatalog {
  constructor(private readonly sources: Record<string, LogSource>) {}

  async list(): Promise<CatalogEntry[]> {
    return Object.entries(this.sources).map(([name, source]) => ({
      name,
      source,
    }))
  }
}
