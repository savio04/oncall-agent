import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"

export interface PostJsonOptions {
  url: string
  headers: Record<string, string>
  body: unknown
  signal: AbortSignal
  /** Secret to scrub from anything we surface. */
  secret: string
  fetchImplementation: typeof fetch
  /** Retries after the first attempt (429/5xx/network only). */
  retries: number
  backoffMs: number
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms)

    function done() {
      clearTimeout(timer)
      signal.removeEventListener("abort", done)
      resolve()
    }

    signal.addEventListener("abort", done, { once: true })
  })

const scrub = (text: string, secret: string) =>
  secret ? text.split(secret).join("[redacted]") : text

function apiMessage(payload: unknown, secret: string): string {
  const message = (payload as { error?: { message?: unknown } } | null)?.error
    ?.message

  return typeof message === "string" ? scrub(message, secret).slice(0, 300) : ""
}

function failure(status: number, payload: unknown, secret: string) {
  const code =
    status === 401 || status === 403
      ? agentErrorCodes.llmAuthFailed
      : status === 429
        ? agentErrorCodes.llmRateLimited
        : status >= 500
          ? agentErrorCodes.llmUnavailable
          : agentErrorCodes.llmRequestRejected

  return new AppError(`LLM API answered HTTP ${status}`, code, {
    status,
    api: apiMessage(payload, secret),
  })
}

/**
 * POST JSON and parse the JSON answer. Maps HTTP errors to coded `AppError`
 * (the key is never part of a message or detail); retries only 429/5xx and
 * network errors, with a small bounded backoff. Aborts propagate as thrown.
 */
export async function postJson(options: PostJsonOptions): Promise<unknown> {
  const { signal, secret } = options
  let last: AppError | undefined

  for (let attempt = 0; attempt <= options.retries; attempt++) {
    if (attempt > 0) {
      await sleep(options.backoffMs * 2 ** (attempt - 1), signal)
    }

    signal.throwIfAborted()

    let response: Response

    try {
      response = await options.fetchImplementation(options.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...options.headers },
        body: JSON.stringify(options.body),
        signal,
      })
    } catch (error) {
      if (signal.aborted) throw error

      last = new AppError(
        "Could not reach the LLM API",
        agentErrorCodes.llmUnavailable,
      )
      continue
    }

    let payload: unknown = null

    try {
      payload = await response.json()
    } catch {
      if (signal.aborted) signal.throwIfAborted()
    }

    if (response.ok) {
      if (payload === null || typeof payload !== "object") {
        throw new AppError(
          "LLM API returned an unreadable body",
          agentErrorCodes.llmBadResponse,
        )
      }

      return payload
    }

    last = failure(response.status, payload, secret)

    if (response.status !== 429 && response.status < 500) throw last
  }

  throw last!
}
