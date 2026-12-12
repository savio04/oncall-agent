import { AppError } from "@/core/errors/app-error"
import {
  LlmProvider,
  LlmRequest,
  LlmResponse,
  ToolCall,
} from "@/domain/agent/application/gateways/llm-provider"

/** Prices that turn 500 input + 500 output tokens into exactly US$ 0.001. */
export const fakePrices = { inputPerMtokUsd: 1, outputPerMtokUsd: 1 }
export const defaultUsage = { inputTokens: 500, outputTokens: 500 }

export type Script = (
  request: LlmRequest,
  call: number,
) => LlmResponse | Promise<LlmResponse>

export const say = (text: string, usage = defaultUsage): LlmResponse => ({
  text,
  toolCalls: [],
  usage,
  stopReason: "end",
})

export const callTools = (
  calls: Omit<ToolCall, "id">[],
  usage = defaultUsage,
  text = "",
): LlmResponse => ({
  text,
  toolCalls: calls.map((call, index) => ({ ...call, id: `call_${index}` })),
  usage,
  stopReason: "tool_use",
})

/** Rejects when the run is aborted (a model call that never answers). */
export const hang = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"))

    if (signal.aborted) onAbort()
    else signal.addEventListener("abort", onAbort, { once: true })
  })

const lastUserText = (request: LlmRequest) =>
  [...request.messages].reverse().find((message) => message.role === "user")
    ?.text ?? ""

/**
 * Default behaviour, keyed by the prompt (like the old fake `claude`):
 *  - "sleep": never answers until aborted
 *  - "edit...": write_file new.txt, then ends
 *  - "secret...": tries to write .env (the tool refuses), then ends
 *  - "forbidden...": calls a tool that is not in the mode's list, then ends
 *  - "spend...": reads a file on every turn, costing US$ 0.2 per turn, forever
 *  - "fail...": the model API is down
 *  - anything else: answers "ok" (US$ 0.001); inspect `requests` for what it was sent
 */
export const defaultScript: Script = (request) => {
  const prompt = lastUserText(request)
  const afterTools = request.messages.at(-1)?.role === "tool"

  if (prompt === "sleep") return hang(request.signal) as never

  if (prompt.startsWith("fail")) {
    throw new AppError("down", "LLM_UNAVAILABLE")
  }

  if (prompt.startsWith("spend")) {
    return callTools([{ name: "read_file", arguments: { path: "a.txt" } }], {
      inputTokens: 200_000,
      outputTokens: 0,
    })
  }

  if (!afterTools && prompt.startsWith("edit")) {
    return callTools([
      {
        name: "write_file",
        arguments: { path: "new.txt", content: "new content\n" },
      },
    ])
  }

  if (!afterTools && prompt.startsWith("secret")) {
    return callTools([
      { name: "write_file", arguments: { path: ".env", content: "TOKEN=1\n" } },
    ])
  }

  if (!afterTools && prompt.startsWith("forbidden")) {
    return callTools([{ name: "run_tests", arguments: {} }])
  }

  return say("ok")
}

/** Scripted model for integration tests: no network, no cost. */
export class FakeLlmProvider extends LlmProvider {
  /** Every request received (messages are snapshots). */
  readonly requests: (LlmRequest & { aborted: () => boolean })[] = []

  constructor(private readonly script: Script = defaultScript) {
    super()
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push({
      ...request,
      messages: structuredClone(request.messages),
      aborted: () => request.signal.aborted,
    })

    return this.script(request, this.requests.length - 1)
  }
}
