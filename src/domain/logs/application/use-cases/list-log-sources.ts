import { inject, injectable } from "tsyringe"
import type {
  CatalogEntry,
  LogSourceCatalog,
} from "../gateways/log-source-catalog"

@injectable()
export class ListLogSourcesUseCase {
  constructor(
    @inject("LogSourceCatalog") private readonly catalog: LogSourceCatalog,
  ) {}

  async execute(): Promise<{ sources: CatalogEntry[] }> {
    return { sources: await this.catalog.list() }
  }
}
