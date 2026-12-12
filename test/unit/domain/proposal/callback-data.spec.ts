import { describe, expect, it } from "vitest"
import {
  encodeCallbackData,
  parseCallbackData,
} from "@/domain/proposal/application/services/callback-data"

const hash = "0123456789abcdef".repeat(4)

describe("callback data", () => {
  it("encodes <letter>:<id12>:<hash16> within Telegram's 64 bytes", () => {
    const data = encodeCallbackData({
      action: "approve",
      proposalId: "a1b2c3d4e5f6",
      diffHash: hash,
    })
    expect(data).toBe("a:a1b2c3d4e5f6:0123456789abcdef")
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64)
  })

  it.each([
    ["approve", "a"],
    ["confirm", "y"],
    ["reject", "r"],
    ["adjust", "j"],
  ] as const)("round-trips %s", (action, letter) => {
    const data = encodeCallbackData({
      action,
      proposalId: "a1b2c3d4e5f6",
      diffHash: hash,
    })
    expect(data.startsWith(`${letter}:`)).toBe(true)
    expect(parseCallbackData(data)).toEqual({
      action,
      proposalId: "a1b2c3d4e5f6",
      hashPrefix: hash.slice(0, 16),
    })
  })

  it.each([
    "junk",
    "a:../../x:y",
    "x:a1b2c3d4e5f6:0123456789abcdef",
    "a:a1b2c3d4e5f:0123456789abcdef",
    "a:a1b2c3d4e5f6:0123456789abcde",
    "a:A1B2C3D4E5F6:0123456789abcdef",
    "",
  ])("rejects %j", (data) => {
    expect(parseCallbackData(data)).toBeNull()
  })
})
