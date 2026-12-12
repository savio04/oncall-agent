import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import {
  SystemLogReader,
  type CommandRunner,
} from "@/infra/logs/system-log-reader"

const directory = mkdtempSync(join(tmpdir(), "oncall-agent-logs-"))

afterAll(() => rmSync(directory, { recursive: true, force: true }))

describe("SystemLogReader - file", () => {
  const reader = new SystemLogReader()

  it("returns the last lines", async () => {
    const path = join(directory, "app.log")

    writeFileSync(
      path,
      Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n") +
        "\n",
    )

    expect(await reader.read({ type: "file", path }, { maxLines: 3 })).toEqual([
      "line 8",
      "line 9",
      "line 10",
    ])
  })

  it("on a large file reads only the end and drops the cut line", async () => {
    const path = join(directory, "big.log")

    writeFileSync(
      path,
      Array.from({ length: 1000 }, (_, index) => `line-${index}`).join("\n") +
        "\n",
    )

    const lines = await reader.read({ type: "file", path }, { maxBytes: 100 })

    expect(lines.at(-1)).toBe("line-999")
    expect(lines.every((line) => /^line-\d+$/.test(line))).toBe(true)
  })

  it("fails when the file does not exist", async () => {
    await expect(
      reader.read({ type: "file", path: join(directory, "missing.log") }),
    ).rejects.toThrow()
  })
})

describe("SystemLogReader - journalctl and docker", () => {
  const calls: [string, string[]][] = []
  const fake: CommandRunner = async (command, args) => {
    calls.push([command, args])

    return "a\nb\n"
  }
  const reader = new SystemLogReader(fake)

  it("builds a read-only journalctl command, without a shell", async () => {
    const lines = await reader.read(
      { type: "journalctl", unit: "mysite.service" },
      { since: "2h", maxLines: 50 },
    )

    expect(lines).toEqual(["a", "b"])
    expect(calls.at(-1)).toEqual([
      "journalctl",
      [
        "-u",
        "mysite.service",
        "--no-pager",
        "-o",
        "short-iso",
        "-n",
        "50",
        "--since",
        "2 hours ago",
      ],
    ])
  })

  it("builds docker logs", async () => {
    await reader.read(
      { type: "docker", container: "web" },
      { since: "30m", maxLines: 10 },
    )

    expect(calls.at(-1)).toEqual([
      "docker",
      ["logs", "--timestamps", "--tail", "10", "--since", "30m", "web"],
    ])
  })

  it("rejects names and windows that could become argument injection", async () => {
    await expect(
      reader.read({ type: "docker", container: "web; rm -rf /" }),
    ).rejects.toThrow(/Invalid container name/)
    await expect(
      reader.read({ type: "journalctl", unit: "--vacuum-size=1" }),
    ).rejects.toThrow(/Invalid unit name/)
    await expect(
      reader.read(
        { type: "docker", container: "web" },
        { since: "1h --follow" },
      ),
    ).rejects.toThrow(/Invalid window/)
  })
})
