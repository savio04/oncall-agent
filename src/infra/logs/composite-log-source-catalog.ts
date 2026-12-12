import type {
  CatalogEntry,
  LogSourceCatalog,
} from "@/domain/logs/application/gateways/log-source-catalog"

/** Merges catalogs; on a name collision the earlier catalog wins. */
export class CompositeLogSourceCatalog implements LogSourceCatalog {
  private readonly catalogs: LogSourceCatalog[]

  constructor(...catalogs: LogSourceCatalog[]) {
    this.catalogs = catalogs
  }

  async list(): Promise<CatalogEntry[]> {
    const seen = new Set<string>()
    const merged: CatalogEntry[] = []

    for (const catalog of this.catalogs) {
      for (const entry of await catalog.list()) {
        if (seen.has(entry.name)) continue

        seen.add(entry.name)
        merged.push(entry)
      }
    }

    return merged
  }
}
