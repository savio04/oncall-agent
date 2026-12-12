import { lstat, readdir } from "node:fs/promises"
import { join } from "node:path"
import type {
  CatalogEntry,
  LogSourceCatalog,
} from "@/domain/logs/application/gateways/log-source-catalog"

const filePattern = /^([A-Za-z0-9][A-Za-z0-9._@-]{0,127})\.log$/

/**
 * One source per regular `*.log` file of a folder (e.g. pm2's ~/.pm2/logs).
 * Non-recursive, no symlinks, re-scanned on every call (new apps show up
 * without a restart). Sorted by modification time, newest first.
 */
export class DirectoryLogSourceCatalog implements LogSourceCatalog {
  constructor(private readonly directory: string) {}

  async list(): Promise<CatalogEntry[]> {
    let names: string[]

    try {
      names = await readdir(this.directory)
    } catch {
      return []
    }

    const entries: CatalogEntry[] = []

    for (const file of names) {
      const match = filePattern.exec(file)

      if (!match) continue

      const path = join(this.directory, file)

      try {
        const info = await lstat(path)

        if (!info.isFile()) continue

        entries.push({
          name: match[1]!,
          source: { type: "file", path },
          sizeBytes: info.size,
          modifiedAt: info.mtime,
        })
      } catch {
        // vanished between readdir and lstat (rotation): skip
      }
    }

    return entries.sort(
      (a, b) =>
        b.modifiedAt!.getTime() - a.modifiedAt!.getTime() ||
        a.name.localeCompare(b.name),
    )
  }
}
