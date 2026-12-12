import { Bot, GrammyError, HttpError } from "grammy"
import { describe, expect, it } from "vitest"
import {
  retryTransformer,
  type RetryOptions,
} from "@/infra/telegram/middlewares/retry-transformer"

type Previous = (
  method: string,
  payload: unknown,
  signal?: AbortSignal,
) => Promise<never>
const okResponse = { ok: true }
const failure = (error_code: number, parameters?: { retry_after: number }) => ({
  ok: false,
  error_code,
  parameters,
})
const networkDown = (code: string) =>
  new HttpError(
    "network",
    Object.assign(new TypeError("fetch failed"), { cause: { code } }),
  )

/** Fake `previous` that returns/throws the queued responses and counts calls; after the queue, always okResponse. */
function setup(queue: unknown[], options: RetryOptions = {}) {
  const waits: number[] = []
  let calls = 0
  const previous: Previous = async () => {
    calls++
    const next = queue.length > 0 ? queue.shift() : okResponse
    if (next instanceof Error) throw next
    return next as never
  }
  const transformer = retryTransformer({
    sleep: async (ms) => void waits.push(ms),
    random: () => 0,
    ...options,
  })
  return {
    waits,
    calls: () => calls,
    run: (method: string) =>
      (transformer as (...args: unknown[]) => Promise<unknown>)(
        previous,
        method,
        {},
      ),
  }
}

describe("retryTransformer", () => {
  it("429 waits retry_after and then works", async () => {
    const harness = setup([failure(429, { retry_after: 3 })])
    expect(await harness.run("sendMessage")).toEqual(okResponse)
    expect(harness.waits).toEqual([3000])
    expect(harness.calls()).toBe(2)
  })

  it("retry_after respects the configured cap", async () => {
    const harness = setup([failure(429, { retry_after: 999 })], {
      maxRetryAfterMs: 5000,
    })
    await harness.run("sendMessage")
    expect(harness.waits).toEqual([5000])
  })

  it("sendMessage with 5xx is NOT retried and the error comes out", async () => {
    const harness = setup([failure(502)])
    expect(await harness.run("sendMessage")).toEqual(failure(502))
    expect(harness.calls()).toBe(1)
    expect(harness.waits).toEqual([])
  })

  it("sendMessage with a timeout/cut connection (ambiguous) is not retried", async () => {
    for (const code of ["ECONNRESET", "ETIMEDOUT", "UND_ERR_SOCKET"]) {
      const harness = setup([networkDown(code)])
      await expect(harness.run("sendMessage")).rejects.toBeInstanceOf(HttpError)
      expect(harness.calls()).toBe(1)
    }
  })

  it("sendChatAction with 5xx is retried", async () => {
    const harness = setup([failure(500), failure(503)])
    expect(await harness.run("sendChatAction")).toEqual(okResponse)
    expect(harness.calls()).toBe(3)
  })

  it("ECONNREFUSED/ENOTFOUND/EAI_AGAIN on sendMessage are retried", async () => {
    for (const code of ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]) {
      const harness = setup([networkDown(code)])
      expect(await harness.run("sendMessage")).toEqual(okResponse)
      expect(harness.calls()).toBe(2)
    }
  })

  it("respects the attempt limit (response and exception)", async () => {
    const a = setup(Array(10).fill(failure(429, { retry_after: 1 })), {
      maxAttempts: 3,
    })
    expect(await a.run("sendMessage")).toEqual(failure(429, { retry_after: 1 }))
    expect(a.calls()).toBe(3)

    const b = setup(Array(10).fill(networkDown("ECONNREFUSED")), {
      maxAttempts: 3,
    })
    await expect(b.run("sendMessage")).rejects.toBeInstanceOf(HttpError)
    expect(b.calls()).toBe(3)

    const c = setup(Array(10).fill(failure(500)), { maxAttempts: 3 })
    await c.run("getMe")
    expect(c.calls()).toBe(3)
  })

  it("400 and 403 are never retried", async () => {
    for (const code of [400, 401, 403, 404]) {
      const harness = setup([failure(code)])
      expect(await harness.run("sendChatAction")).toEqual(failure(code))
      expect(harness.calls()).toBe(1)
    }
  })

  it("backoff grows and respects the cap; jitter only shortens", async () => {
    const harness = setup(Array(6).fill(failure(500)), {
      maxAttempts: 7,
      baseMs: 100,
      maxDelayMs: 500,
    })
    await harness.run("getMe")
    expect(harness.waits).toEqual([100, 200, 400, 500, 500, 500])

    const jittered = setup([failure(500), failure(500)], {
      baseMs: 100,
      maxDelayMs: 500,
      jitter: 0.2,
      random: () => 1,
    })
    await jittered.run("getMe")
    expect(jittered.waits).toEqual([80, 160])
  })

  it("sendMessage is never called twice in an ambiguous case", async () => {
    for (const queue of [
      [failure(500)],
      [failure(504)],
      [networkDown("ECONNRESET")],
      [
        new HttpError(
          "timeout",
          new Error("Request to 'sendMessage' timed out"),
        ),
      ],
    ]) {
      const harness = setup(queue)
      await harness.run("sendMessage").catch(() => undefined)
      expect(harness.calls()).toBe(1)
    }
  })

  it("integrated with the bot: the error becomes GrammyError only after exhausting; 429 is transparent", async () => {
    const bot = new Bot("123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0", {
      botInfo: { id: 1, is_bot: true, first_name: "B", username: "b" } as never,
    })
    let count = 0
    let always429 = false
    // the last installed is the outermost: the simulated Telegram goes in first
    bot.api.config.use(
      async () =>
        (++count === 1 || always429
          ? failure(429, { retry_after: 1 })
          : { ok: true, result: true }) as never,
    )
    bot.api.config.use(retryTransformer({ sleep: async () => undefined }))
    expect(await bot.api.sendChatAction(1, "typing")).toBe(true)
    expect(count).toBe(2)
    always429 = true
    await expect(bot.api.sendChatAction(1, "typing")).rejects.toBeInstanceOf(
      GrammyError,
    )
  })
})
