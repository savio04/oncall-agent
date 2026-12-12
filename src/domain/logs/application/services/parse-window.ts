import { errorCodes } from "@/core/constants"
import { AppError } from "@/core/errors/app-error"

const unitMs = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const

export const windowPattern = /^\d{1,4}[smhd]$/

/** Converts a window such as "30m", "2h", "1d" to milliseconds. */
export function parseWindowMs(window: string): number {
  const match = /^(\d{1,4})([smhd])$/.exec(window)

  if (!match) {
    throw new AppError(
      "Invalid window (use for example 30m, 2h, 1d)",
      errorCodes.invalidWindow,
    )
  }

  return Number(match[1]) * unitMs[match[2] as keyof typeof unitMs]
}
