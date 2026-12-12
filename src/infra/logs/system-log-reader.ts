import { execFile } from "node:child_process"
import { open, stat } from "node:fs/promises"
import { promisify } from "node:util"
import { errorCodes } from "@/core/constants"
import { AppError } from "@/core/errors/app-error"
import type {
  LogReader,
  ReadLogsOptions,
} from "@/domain/logs/application/gateways/log-reader"
import { windowPattern } from "@/domain/logs/application/services/parse-window"
import type { LogSource } from "@/domain/logs/enterprise/entities/log-source"

const execFileAsync = promisify(execFile)

export type CommandRunner = (command: string, args: string[]) => Promise<string>

const defaultRunner: CommandRunner = async (command, args) => {
  const { stdout } = await execFileAsync(command, args, {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
  })

  return stdout
}

const namePattern = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$/

/** Reads the last lines of a file, without opening it for writing. */
async function tailFile(path: string, maxBytes: number): Promise<string> {
  const { size } = await stat(path)
  const start = Math.max(0, size - maxBytes)
  const handle = await open(path, "r")

  try {
    const buffer = Buffer.alloc(size - start)

    await handle.read(buffer, 0, buffer.length, start)

    const text = buffer.toString("utf8")

    // if we cut in the middle, drop the partial first line
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text
  } finally {
    await handle.close()
  }
}

function journalSince(window: string): string {
  const amount = window.slice(0, -1)
  const unit = { s: "seconds", m: "minutes", h: "hours", d: "days" }[
    window.slice(-1) as "s" | "m" | "h" | "d"
  ]

  return `${amount} ${unit} ago`
}

/** Reads RAW (not yet masked) lines. No command goes through a shell. */
export class SystemLogReader implements LogReader {
  constructor(private readonly run: CommandRunner = defaultRunner) {}

  async read(
    source: LogSource,
    options: ReadLogsOptions = {},
  ): Promise<string[]> {
    const maxLines = options.maxLines ?? 2000

    if (options.since !== undefined && !windowPattern.test(options.since)) {
      throw new AppError(
        `Invalid window: ${options.since}`,
        errorCodes.invalidWindow,
      )
    }

    let text: string

    if (source.type === "file") {
      text = await tailFile(source.path, options.maxBytes ?? 1_000_000)
    } else if (source.type === "journalctl") {
      if (!namePattern.test(source.unit)) {
        throw new AppError(
          `Invalid unit name: ${source.unit}`,
          errorCodes.invalidSource,
        )
      }

      const args = [
        "-u",
        source.unit,
        "--no-pager",
        "-o",
        "short-iso",
        "-n",
        String(maxLines),
      ]

      if (options.since) args.push("--since", journalSince(options.since))

      text = await this.run("journalctl", args)
    } else {
      if (!namePattern.test(source.container)) {
        throw new AppError(
          `Invalid container name: ${source.container}`,
          errorCodes.invalidSource,
        )
      }

      const args = ["logs", "--timestamps", "--tail", String(maxLines)]

      if (options.since) args.push("--since", options.since)

      args.push(source.container)
      text = await this.run("docker", args)
    }

    return text
      .split("\n")
      .filter((line) => line.length > 0)
      .slice(-maxLines)
  }
}
