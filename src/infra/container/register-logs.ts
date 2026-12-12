import { container } from "tsyringe"
import { SystemClock } from "@/core/clock"
import { config } from "@/infra/env/env"
import { SystemLogReader } from "@/infra/logs/system-log-reader"

export function registerLogs() {
  container.register("LogReader", { useFactory: () => new SystemLogReader() })
  container.register("LogSources", { useValue: config.LOG_SOURCES })

  if (!container.isRegistered("Clock")) {
    container.register("Clock", { useValue: new SystemClock() })
  }
}
