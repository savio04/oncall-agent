import { describe, expect, it } from "vitest"
import { sendLong, splitMessage } from "@/infra/telegram/send-long"

const fences = (text: string) =>
  text.split("\n").filter((line) => /^```/.test(line)).length

describe("splitMessage", () => {
  it("short text stays in one message; empty yields nothing", () => {
    expect(splitMessage("hello")).toEqual(["hello"])
    expect(splitMessage("")).toEqual([])
    expect(splitMessage("  \n ")).toEqual([])
  })

  it("splits long text respecting the limit, keeping all content and order", () => {
    const lines = Array.from(
      { length: 300 },
      (_, index) => `line ${index} ` + "x".repeat(30),
    )
    const parts = splitMessage(lines.join("\n"), 500)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every((part) => part.length <= 500)).toBe(true)
    expect(parts.join("\n")).toBe(lines.join("\n"))
  })

  it("a text exactly at the limit is not split", () => {
    expect(splitMessage("a".repeat(100), 100)).toHaveLength(1)
    expect(splitMessage("a".repeat(101), 100).length).toBeGreaterThan(1)
  })

  it("cuts a giant line without passing the limit", () => {
    const parts = splitMessage("z".repeat(5000), 1000)
    expect(parts.every((part) => part.length <= 1000)).toBe(true)
    expect(parts.join("")).toBe("z".repeat(5000))
  })

  it("does not split an emoji when cutting", () => {
    const parts = splitMessage("😀".repeat(400), 101)
    expect(parts.every((part) => part.length <= 101)).toBe(true)
    expect(parts.join("")).toBe("😀".repeat(400))
    expect(
      parts.every(
        (part) =>
          !/[\ud800-\udbff]$/.test(part) && !/^[\udc00-\udfff]/.test(part),
      ),
    ).toBe(true)
  })

  it("a break inside a code block closes and reopens it with the same language", () => {
    const code = Array.from(
      { length: 80 },
      (_, index) => `const v${index} = ${index};`,
    )
    const text = ["See the snippet:", "```ts", ...code, "```", "The end."].join(
      "\n",
    )
    const parts = splitMessage(text, 300)
    expect(parts.length).toBeGreaterThan(2)
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(300)
      expect(fences(part) % 2).toBe(0) // balanced blocks in every message
    }
    expect(parts[1]!.startsWith("```ts\n")).toBe(true)
    // every code line is still there, in order
    const seen = parts
      .join("\n")
      .split("\n")
      .filter((line) => line.startsWith("const v"))
    expect(seen).toEqual(code)
    expect(parts.at(-1)).toContain("The end.")
  })

  it("a code block that fits whole is unchanged", () => {
    const text = "before\n```js\nlet a = 1;\n```\nafter"
    expect(splitMessage(text, 200)).toEqual([text])
  })

  it("never yields a message with only a block header, even with a small limit", () => {
    const text = "```\n" + "a".repeat(60) + "\n```"
    const parts = splitMessage(text, 50)
    expect(parts.every((part) => part.length <= 50)).toBe(true)
    expect(
      parts.every((part) => part.replace(/```\w*/g, "").trim().length > 0),
    ).toBe(true)
  })
})

describe("sendLong", () => {
  it("sends the parts in order", async () => {
    const sent: string[] = []
    await sendLong(
      async (text) => {
        sent.push(text)
      },
      "a\n".repeat(30).trim(),
      20,
    )
    expect(sent.length).toBeGreaterThan(1)
    expect(sent.join("\n")).toBe("a\n".repeat(30).trim())
  })

  it("stops at the first send failure", async () => {
    let calls = 0
    await expect(
      sendLong(
        async () => {
          if (++calls === 2) throw new Error("telegram down")
        },
        "b\n".repeat(30).trim(),
        20,
      ),
    ).rejects.toThrow("telegram down")
    expect(calls).toBe(2)
  })
})
