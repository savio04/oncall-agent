import { Bot } from "grammy"
import { describe, expect, it } from "vitest"
import { dedupUpdates } from "@/infra/telegram/middlewares/dedup-updates"

describe("dedupUpdates", () => {
  const context = (id: number) => ({ update: { update_id: id } }) as never

  it("the same update_id twice calls the handler once; new ones pass", async () => {
    const middleware = dedupUpdates()
    const seen: number[] = []
    const next = (id: number) => async () => void seen.push(id)
    await middleware(context(1), next(1))
    await middleware(context(1), next(1))
    await middleware(context(2), next(2))
    expect(seen).toEqual([1, 2])
  })

  it("a bounded window forgets the oldest id", async () => {
    const middleware = dedupUpdates(2)
    let count = 0
    const next = async () => void count++
    for (const id of [1, 2, 3]) await middleware(context(id), next) // 1 leaves the window
    await middleware(context(3), next) // still remembered
    expect(count).toBe(3)
    await middleware(context(1), next) // forgotten: passes again
    expect(count).toBe(4)
  })

  it("works with a real bot: a repeated update through handleUpdate is processed once", async () => {
    const bot = new Bot("123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0", {
      botInfo: { id: 1, is_bot: true, first_name: "B", username: "b" } as never,
    })
    let count = 0
    bot.use(dedupUpdates())
    bot.on("message", () => void count++)
    const update = {
      update_id: 77,
      message: {
        message_id: 1,
        date: 0,
        text: "hi",
        from: { id: 1, is_bot: false, first_name: "x" },
        chat: { id: 1, type: "private" },
      },
    } as never
    await bot.handleUpdate(update)
    await bot.handleUpdate(update)
    expect(count).toBe(1)
  })
})
