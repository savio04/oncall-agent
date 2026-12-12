import type {
  LogReader,
  ReadLogsOptions,
} from "@/domain/logs/application/gateways/log-reader"
import type { LogSource } from "@/domain/logs/enterprise/entities/log-source"

export class FakeLogReader implements LogReader {
  public calls: { source: LogSource; options?: ReadLogsOptions }[] = []

  constructor(
    public lines: string[] = [],
    public failure?: Error,
  ) {}

  async read(source: LogSource, options?: ReadLogsOptions) {
    this.calls.push({ source, options })

    if (this.failure) throw this.failure

    return this.lines
  }
}
