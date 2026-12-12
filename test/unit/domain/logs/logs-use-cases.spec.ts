import { describe, expect, it } from "vitest"
import { errorCodes } from "@/core/constants"
import type { Clock } from "@/core/clock"
import { GetErrorSummaryUseCase } from "@/domain/logs/application/use-cases/get-error-summary"
import { SearchLogsUseCase } from "@/domain/logs/application/use-cases/search-logs"
import type { LogSource } from "@/domain/logs/enterprise/entities/log-source"
import { FakeLogReader } from "../../../helpers/fake-log-reader"

const now = new Date("2026-12-09T12:00:00Z")
const clock: Clock = { now: () => now }
const iso = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString()

const lines = [
  `${iso(200)} ERROR old: yesterday failure`,
  `${iso(30)} ERROR checkout failed user=ana.silva@example.com order 1`,
  `${iso(20)} ERROR checkout failed user=ana.silva@example.com order 2`,
  `${iso(10)} INFO  payment ok`,
  `${iso(5)} ERROR gateway refused Authorization: Bearer abc123def456ghi789`,
]

const sources: Record<string, LogSource> = {
  app: { type: "file", path: "/var/log/app.log" },
}

function build(reader = new FakeLogReader(lines)) {
  return {
    reader,
    search: new SearchLogsUseCase(reader, clock, sources),
    summary: new GetErrorSummaryUseCase(reader, clock, sources),
  }
}

describe("SearchLogsUseCase", () => {
  it("masks before returning and uses the only source by default", async () => {
    const { search, reader } = build()
    const { groups } = await search.execute({})
    const text = groups.map((group) => group.example).join("\n")

    expect(text).toContain("[EMAIL]")
    expect(text).not.toContain("ana.silva@example.com")
    expect(text).not.toContain("abc123def456ghi789")
    expect(reader.calls[0]!.source).toEqual(sources.app)
  })

  it("groups repeated lines with count", async () => {
    const { search } = build()
    const { groups } = await search.execute({ level: "error", since: "1h" })

    expect(groups.map((group) => group.count)).toEqual([2, 1])
  })

  it("filters by level and text", async () => {
    const { search } = build()
    const { groups } = await search.execute({
      level: "error",
      query: "gateway",
    })

    expect(groups).toHaveLength(1)
    expect(groups[0]!.example).toContain("gateway refused")
  })

  it("text search is not an oracle for masked data", async () => {
    const { search } = build()
    const result = await search.execute({ query: "ana.silva@example.com" })

    expect(result).toEqual({ groups: [], omitted: 0 })
  })

  it("reports omitted groups when over the limit", async () => {
    const { search } = build()
    const { groups, omitted } = await search.execute({ limit: 2 })

    expect(groups).toHaveLength(2)
    expect(omitted).toBeGreaterThan(0)
  })

  it("rejects an unknown source listing the valid ones", async () => {
    const { search } = build()

    await expect(search.execute({ source: "other" })).rejects.toMatchObject({
      code: errorCodes.invalidSource,
      message: expect.stringContaining("app"),
    })
  })

  it("hides the underlying reader failure", async () => {
    const { search } = build(
      new FakeLogReader([], new Error("ENOENT /secret/path")),
    )
    const failure = await search.execute({}).catch((error: Error) => error)

    expect(failure).toMatchObject({ code: errorCodes.sourceUnreadable })
    expect((failure as Error).message).not.toContain("/secret/path")
  })

  it("rejects an invalid window", async () => {
    const { search } = build()

    await expect(
      search.execute({ since: "1h --follow" }),
    ).rejects.toMatchObject({ code: errorCodes.invalidWindow })
  })
})

describe("GetErrorSummaryUseCase", () => {
  it("groups errors in the window with count and first/last occurrence", async () => {
    const { summary } = build()
    const { groups } = await summary.execute({ since: "1h" })

    expect(groups[0]).toMatchObject({
      count: 2,
      first: iso(30),
      last: iso(20),
    })
    expect(groups.map((group) => group.example).join("\n")).not.toContain("old")
  })

  it("returns no groups when there are no errors", async () => {
    const { summary } = build(new FakeLogReader([`${iso(1)} INFO fine`]))

    expect(await summary.execute({})).toEqual({ groups: [] })
  })
})
