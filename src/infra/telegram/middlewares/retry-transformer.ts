import type { RawApi, Transformer as GrammyTransformer } from "grammy"

/**
 * Real shape in grammY 1.48: the transformer receives the raw Telegram
 * response ({ok:false, error_code, ...}) as a resolved value; network/timeout
 * failures arrive as an HttpError exception (the original cause is in .error,
 * and the system code, e.g. ECONNREFUSED, in .error.cause.code).
 */
interface RawResponse {
  ok: boolean
  error_code?: number
  parameters?: { retry_after?: number }
}
type Call = (
  method: string,
  payload: unknown,
  signal?: AbortSignal,
) => Promise<RawResponse>
type Transformer = (
  previous: Call,
  method: string,
  payload: unknown,
  signal?: AbortSignal,
) => Promise<RawResponse>

export interface RetryOptions {
  /** Total attempts (including the first). */
  maxAttempts?: number
  baseMs?: number
  maxDelayMs?: number
  /** Cap on the retry_after Telegram asks for. */
  maxRetryAfterMs?: number
  /** Fraction of the delay subject to jitter (0 to 1). */
  jitter?: number
  sleep?: (ms: number) => Promise<void>
  random?: () => number
}

/** Repeating these methods is harmless: the final effect is the same. */
const idempotentMethods = new Set([
  "getMe",
  "sendChatAction",
  "answerCallbackQuery",
  "editMessageText",
  "editMessageReplyMarkup",
  "deleteMessage",
])

/** Codes proving the request never reached Telegram. */
const beforeSending = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"])

function networkCode(error: unknown): string | undefined {
  let current = error as
    { code?: unknown; cause?: unknown; error?: unknown } | undefined

  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current.code === "string") return current.code
    current = (current.cause ?? current.error) as typeof current
  }

  return undefined
}

/**
 * API transformer: 429 always retries; 5xx only on idempotent methods;
 * network errors only when provably before sending.
 */
export function retryTransformer(
  options: RetryOptions = {},
): GrammyTransformer<RawApi> {
  const {
    maxAttempts = 4,
    baseMs = 500,
    maxDelayMs = 10_000,
    maxRetryAfterMs = 30_000,
    jitter = 0.2,
  } = options
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const random = options.random ?? Math.random

  /** Exponential with a cap; jitter only shortens, so it never passes the cap. */
  function delay(attempt: number): number {
    const exponential = Math.min(baseMs * 2 ** (attempt - 1), maxDelayMs)

    return Math.round(exponential * (1 - jitter * random()))
  }

  const transformer: Transformer = async (
    previous,
    method,
    payload,
    signal,
  ) => {
    for (let attempt = 1; ; attempt++) {
      let wait: number

      try {
        const response = await previous(method, payload, signal)

        if (response.ok || attempt >= maxAttempts) return response

        const code = response.error_code ?? 0

        if (code === 429) {
          wait = Math.min(
            (response.parameters?.retry_after ?? 1) * 1000,
            maxRetryAfterMs,
          )
        } else if (code >= 500 && idempotentMethods.has(method)) {
          wait = delay(attempt)
        } else {
          return response
        }
      } catch (error) {
        const code = networkCode(error)
        const safe = code !== undefined && beforeSending.has(code)

        if (!safe || attempt >= maxAttempts) throw error

        wait = delay(attempt)
      }

      await sleep(wait)
    }
  }

  return transformer as never
}
