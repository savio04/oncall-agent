import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CompositeLogSourceCatalog } from "@/infra/logs/composite-log-source-catalog"
import { DirectoryLogSourceCatalog } from "@/infra/logs/directory-log-source-catalog"
import { StaticLogSourceCatalog } from "@/infra/logs/static-log-source-catalog"

let directory: string

const touch = (name: string, secondsAgo: number, content = "x\n") => {
  const path = join(directory, name)
  const time = new Date(Date.now() - secondsAgo * 1000)

  writeFileSync(path, content)
  utimesSync(path, time, time)
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-catalog-"))
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe("DirectoryLogSourceCatalog", () => {
  it("lists only regular *.log files, named without the extension, newest first", async () => {
    touch("api-out.log", 30, "hello\n")
    touch("api-error.log", 10)
    touch("api-out__2026-12-10_00-00-00.log", 20)
    touch("empty.log", 40, "")
    touch("notes.txt", 5)
    touch("app.log.1", 5)
    touch(".hidden.log", 5)
    touch("bad name.log", 5)
    mkdirSync(join(directory, "sub.log"))
    symlinkSync(join(directory, "api-out.log"), join(directory, "link.log"))

    const entries = await new DirectoryLogSourceCatalog(directory).list()

    expect(entries.map((entry) => entry.name)).toEqual([
      "api-error",
      "api-out__2026-12-10_00-00-00",
      "api-out",
      "empty",
    ])
    expect(entries[2]).toMatchObject({
      source: { type: "file", path: join(directory, "api-out.log") },
      sizeBytes: 6,
    })
    expect(entries[2]!.modifiedAt).toBeInstanceOf(Date)
  })

  it("re-scans on every call", async () => {
    const catalog = new DirectoryLogSourceCatalog(directory)

    expect(await catalog.list()).toEqual([])
    touch("new-app-out.log", 1)
    expect((await catalog.list()).map((entry) => entry.name)).toEqual([
      "new-app-out",
    ])
  })

  it("a missing folder has no sources", async () => {
    expect(
      await new DirectoryLogSourceCatalog(join(directory, "nope")).list(),
    ).toEqual([])
  })
})

describe("CompositeLogSourceCatalog", () => {
  it("merges and lets the first catalog win on a name collision", async () => {
    touch("app.log", 1)
    touch("other.log", 2)
    const catalog = new CompositeLogSourceCatalog(
      new StaticLogSourceCatalog({ app: { type: "docker", container: "web" } }),
      new DirectoryLogSourceCatalog(directory),
    )
    const entries = await catalog.list()

    expect(entries.map((entry) => entry.name)).toEqual(["app", "other"])
    expect(entries[0]!.source).toEqual({ type: "docker", container: "web" })
  })
})
