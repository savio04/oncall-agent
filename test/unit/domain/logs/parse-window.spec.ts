import { describe, expect, it } from "vitest"
import { errorCodes } from "@/core/constants"
import { parseWindowMs } from "@/domain/logs/application/services/parse-window"

describe("parseWindowMs", () => {
  it("converts seconds, minutes, hours and days to milliseconds", () => {
    expect(parseWindowMs("30s")).toBe(30_000)
    expect(parseWindowMs("30m")).toBe(1_800_000)
    expect(parseWindowMs("2h")).toBe(7_200_000)
    expect(parseWindowMs("1d")).toBe(86_400_000)
  })

  it("rejects anything that is not <number><unit>", () => {
    for (const bad of ["1h --follow", "h", "10", "12345m", "1w"]) {
      expect(() => parseWindowMs(bad)).toThrow(
        expect.objectContaining({ code: errorCodes.invalidWindow }),
      )
    }
  })
})
