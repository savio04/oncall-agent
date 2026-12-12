import { describe, expect, it } from "vitest"
import {
  dedup,
  filterLevel,
  filterSince,
  lineLevel,
  sample,
} from "@/domain/logs/application/services/reduce"

describe("dedup", () => {
  it("groups equal lines ignoring date, numbers and ids, with count and positions", () => {
    const groups = dedup([
      "2026-12-09T10:00:01Z ERROR timeout order 101 after 3000ms",
      "2026-12-09T10:00:05Z ERROR timeout order 202 after 3100ms",
      "2026-12-09T10:00:09Z INFO ok",
      "2026-12-09T10:01:00Z ERROR timeout order 303 after 2900ms",
    ])

    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ count: 3, firstLine: 0, lastLine: 3 })
    expect(groups[0]!.example).toContain("order 101")
    expect(groups[1]).toMatchObject({ count: 1 })
  })

  it("ignores blank lines", () => {
    expect(dedup(["", "   ", "x"])).toHaveLength(1)
  })
})

describe("filterLevel", () => {
  const lines = [
    "DEBUG a",
    "INFO b",
    "WARN c",
    "ERROR d",
    "    at stack.trace()",
    "FATAL e",
  ]

  it("keeps the minimum level and lines without level (stack continuation)", () => {
    expect(filterLevel(lines, "error")).toEqual([
      "ERROR d",
      "    at stack.trace()",
      "FATAL e",
    ])
  })

  it("stack trace inherits the error level and goes away with lines below the minimum", () => {
    const input = [
      "INFO ok",
      "    at a.trace()",
      "ERROR boom",
      "    at b.js:1",
      "    at c.js:2",
      "WARN x",
      "    at d.js:3",
    ]

    expect(filterLevel(input, "error")).toEqual([
      "ERROR boom",
      "    at b.js:1",
      "    at c.js:2",
    ])
  })

  it("recognizes levels", () => {
    expect(lineLevel("x Exception: boom")).toBe("error")
    expect(lineLevel("nothing here")).toBeNull()
  })
})

describe("filterSince", () => {
  it("cuts old lines and keeps the continuation of recent ones", () => {
    const lines = [
      "2026-12-09T08:00:00Z ERROR old",
      "  at old.js:1",
      "2026-12-09T11:00:00Z ERROR new",
      "  at new.js:2",
    ]

    expect(filterSince(lines, new Date("2026-12-09T10:00:00Z"))).toEqual([
      lines[2],
      lines[3],
    ])
  })
})

describe("sample", () => {
  it("leaves items alone when they fit the limit", () => {
    expect(sample([1, 2, 3], 5)).toEqual({ items: [1, 2, 3], omitted: 0 })
  })

  it("keeps head and tail and reports how many were omitted", () => {
    expect(sample([1, 2, 3, 4, 5, 6, 7], 4)).toEqual({
      items: [1, 2, 6, 7],
      omitted: 3,
    })
  })
})
