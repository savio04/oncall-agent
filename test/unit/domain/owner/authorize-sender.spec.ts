import { beforeEach, describe, expect, it } from "vitest"
import { Clock } from "@/core/clock"
import { PairingAttempts } from "@/domain/owner/application/services/pairing-attempts"
import { AuthorizeSenderUseCase } from "@/domain/owner/application/use-cases/authorize-sender"
import { CreatePairingCodeUseCase } from "@/domain/owner/application/use-cases/create-pairing-code"
import { PairOwnerUseCase } from "@/domain/owner/application/use-cases/pair-owner"
import { InMemoryOwnerRepository } from "../../../repositories/in-memory-owner-repository"
import { InMemoryPairingCodeRepository } from "../../../repositories/in-memory-pairing-code-repository"

let owners: InMemoryOwnerRepository
let codes: InMemoryPairingCodeRepository
let createCode: CreatePairingCodeUseCase
let build: (maxFailures?: number) => AuthorizeSenderUseCase

const clock: Clock = { now: () => new Date("2026-12-11T10:00:00Z") }
const newCode = async () => {
  const result = await createCode.execute()
  if (result.kind !== "created") throw new Error("expected a created code")
  return result.code
}
const priv = (fromId: number, text?: string) => ({
  fromId,
  chatType: "private" as const,
  ...(text ? { text } : {}),
})

beforeEach(() => {
  owners = new InMemoryOwnerRepository()
  codes = new InMemoryPairingCodeRepository()
  createCode = new CreatePairingCodeUseCase(owners, codes)
  build = (maxFailures = 10) =>
    new AuthorizeSenderUseCase(
      owners,
      new PairOwnerUseCase(owners, codes, clock),
      new PairingAttempts(maxFailures),
    )
})

describe("pairing", () => {
  it("sets the owner on /start with a valid code in a private chat", async () => {
    const gate = build()
    const code = await newCode()
    expect(code).toMatch(/^[0-9a-f]{10}$/)
    expect(await gate.execute(priv(111, `/start ${code}`))).toEqual({
      kind: "paired",
    })
    expect((await owners.find())?.telegramId).toBe(111)
    expect(await gate.execute(priv(111, "hi"))).toEqual({ kind: "owner" })
  })

  it("accepts the /start@BotName <code> form", async () => {
    const gate = build()
    expect(
      await gate.execute(priv(111, `/start@oncall_bot ${await newCode()}`)),
    ).toEqual({ kind: "paired" })
  })

  it("stores only the hash of the code", async () => {
    const code = await newCode()
    expect([...codes.items.keys()]).toHaveLength(1)
    expect(codes.items.has(code)).toBe(false)
  })

  it("is one-time: a second user with the same code is ignored", async () => {
    const gate = build()
    const code = await newCode()
    await gate.execute(priv(111, `/start ${code}`))
    expect(await gate.execute(priv(222, `/start ${code}`))).toEqual({
      kind: "ignore",
    })
    expect((await owners.find())?.telegramId).toBe(111)
  })

  it("ignores messages without a valid code before pairing and nobody becomes owner", async () => {
    const gate = build()
    await newCode()
    for (const text of [
      "hi",
      "/start",
      "/start wrong",
      "/start 0000000000",
      undefined,
    ]) {
      expect(await gate.execute(priv(111, text))).toEqual({ kind: "ignore" })
    }
    expect(await owners.find()).toBeNull()
  })

  it("does not pair in a group, even with the right code", async () => {
    const gate = build()
    const code = await newCode()
    expect(
      await gate.execute({
        fromId: 111,
        chatType: "supergroup",
        text: `/start ${code}`,
      }),
    ).toEqual({ kind: "ignore" })
    expect(await owners.find()).toBeNull()
    expect(await gate.execute(priv(111, `/start ${code}`))).toEqual({
      kind: "paired",
    }) // the code was not spent
  })

  it("locks pairing after repeated failures, even for the right code", async () => {
    const gate = build(3)
    const code = await newCode()
    for (let attempt = 0; attempt < 3; attempt++) {
      await gate.execute(priv(999, "/start aaaaaaaaaa"))
    }
    expect(await gate.execute(priv(111, `/start ${code}`))).toEqual({
      kind: "ignore",
    })
    expect(await owners.find()).toBeNull()
  })

  it("does not generate a code when already paired", async () => {
    const gate = build()
    await gate.execute(priv(111, `/start ${await newCode()}`))
    expect(await createCode.execute()).toEqual({ kind: "already_paired" })
  })
})

describe("after pairing", () => {
  it("only the owner passes; anyone else is ignored in any chat type", async () => {
    const gate = build()
    await gate.execute(priv(111, `/start ${await newCode()}`))
    expect(await gate.execute(priv(222, "hi"))).toEqual({ kind: "ignore" })
    expect(
      await gate.execute({ fromId: 222, chatType: "supergroup", text: "hi" }),
    ).toEqual({ kind: "ignore" })
    expect(
      await gate.execute({ fromId: 111, chatType: "supergroup", text: "hi" }),
    ).toEqual({ kind: "owner" })
  })

  it("does not replace the owner even with another valid code", async () => {
    const gate = build()
    const first = await newCode()
    const other = await newCode()
    await gate.execute(priv(111, `/start ${first}`))
    expect(await gate.execute(priv(222, `/start ${other}`))).toEqual({
      kind: "ignore",
    })
    expect((await owners.find())?.telegramId).toBe(111)
  })
})
