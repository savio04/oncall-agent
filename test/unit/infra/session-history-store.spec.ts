import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { AppError } from "@/core/errors/app-error"
import { LlmMessage } from "@/domain/agent/application/gateways/llm-provider"
import {
  capHistory,
  FileSessionHistoryStore,
} from "@/infra/worker/session-history-store"

const id = "11111111-1111-4111-8111-111111111111"
const messages: LlmMessage[] = [
  { role: "user", text: "hi" },
  {
    role: "assistant",
    text: "",
    toolCalls: [{ id: "c", name: "grep", arguments: { pattern: "x" } }],
  },
  {
    role: "tool",
    results: [{ callId: "c", name: "grep", content: "r", isError: false }],
  },
]
let directory: string
let store: FileSessionHistoryStore

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "oncall-history-"))
  store = new FileSessionHistoryStore(directory)
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as AppError).code
  }
}

describe("FileSessionHistoryStore", () => {
  it("round-trips a history as <dir>/sessions/<uuid>.json, private to the owner", async () => {
    await store.save(id, messages)

    expect(await store.load(id)).toEqual(messages)
    expect(existsSync(join(directory, "sessions", `${id}.json`))).toBe(true)
    expect(
      statSync(join(directory, "sessions", `${id}.json`)).mode & 0o777,
    ).toBe(0o600)
  })

  it("an unknown or corrupt session loads as null", async () => {
    expect(await store.load(id)).toBeNull()

    await store.save(id, messages)
    writeFileSync(join(directory, "sessions", `${id}.json`), "{not json")

    expect(await store.load(id)).toBeNull()
  })

  it("rejects anything that is not a uuid (no path traversal)", async () => {
    for (const bad of [
      "../x",
      "../../etc/passwd",
      `${id}/../${id}`,
      "abc",
      "",
      `${id}.json`,
      "/etc/passwd",
    ]) {
      expect(await codeOf(store.load(bad)), bad).toBe("INVALID_SESSION_ID")
      expect(await codeOf(store.save(bad, messages)), bad).toBe(
        "INVALID_SESSION_ID",
      )
    }

    expect(existsSync(join(directory, "sessions"))).toBe(false)
  })

  it("writes atomically: no temp files left, and a failed write keeps the old file", async () => {
    await store.save(id, messages)
    await store.save(id, [...messages, { role: "user", text: "more" }])

    expect(readdirSync(join(directory, "sessions"))).toEqual([`${id}.json`])
    expect(await store.load(id)).toHaveLength(4)

    const circular: Record<string, unknown> = {}
    circular.self = circular

    await expect(
      store.save(id, [{ role: "user", text: circular as never }]),
    ).rejects.toThrow()
    expect(readdirSync(join(directory, "sessions"))).toEqual([`${id}.json`])
    expect(await store.load(id)).toHaveLength(4)
  })

  it("caps the stored size by blanking the oldest tool results first", async () => {
    const big = "x".repeat(400_000)
    const history: LlmMessage[] = [
      { role: "user", text: "q" },
      ...[1, 2, 3, 4].flatMap<LlmMessage>((index) => [
        {
          role: "assistant",
          text: "",
          toolCalls: [{ id: `c${index}`, name: "read_file", arguments: {} }],
        },
        {
          role: "tool",
          results: [
            {
              callId: `c${index}`,
              name: "read_file",
              content: big,
              isError: false,
            },
          ],
        },
      ]),
    ]
    const capped = capHistory(history)
    const contents = capped.flatMap((message) =>
      message.role === "tool" ? message.results.map((r) => r.content) : [],
    )

    expect(contents[0]).toMatch(/omitted/)
    expect(contents.at(-1)).toBe(big) // newest kept
    expect(Buffer.byteLength(JSON.stringify(capped))).toBeLessThanOrEqual(
      1_000_000,
    )
    expect(history[2]).toMatchObject({ results: [{ content: big }] }) // input untouched

    await store.save(id, history)

    expect(
      readFileSync(join(directory, "sessions", `${id}.json`)).length,
    ).toBeLessThan(1_000_000)
  })
})
