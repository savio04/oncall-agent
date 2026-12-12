import { container } from "tsyringe"
import { SystemClock } from "@/core/clock"
import { config } from "@/infra/env/env"
import { CompositeLogSourceCatalog } from "@/infra/logs/composite-log-source-catalog"
import { DirectoryLogSourceCatalog } from "@/infra/logs/directory-log-source-catalog"
import { StaticLogSourceCatalog } from "@/infra/logs/static-log-source-catalog"
import { SystemLogReader } from "@/infra/logs/system-log-reader"

export function registerLogs() {
  container.register("LogReader", { useFactory: () => new SystemLogReader() })
  container.register("LogSourceCatalog", {
    useFactory: () =>
      new CompositeLogSourceCatalog(
        new StaticLogSourceCatalog(config.LOG_SOURCES),
        ...(config.LOGS_DIR
          ? [new DirectoryLogSourceCatalog(config.LOGS_DIR)]
          : []),
      ),
  })

  if (!container.isRegistered("Clock")) {
    container.register("Clock", { useValue: new SystemClock() })
  }
}
