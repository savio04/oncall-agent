import { inject, injectable } from "tsyringe"

import {
  AgentEvent,
  AgentGateway,
  AgentRunRequest,
  AgentRunStart,
} from "@/domain/agent/application/gateways/agent-gateway"

/** Reads an NDJSON body, yielding each complete line. */
async function* lines(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let rest = ""

  for await (const chunk of body) {
    rest += decoder.decode(chunk, { stream: true })
    let index: number

    while ((index = rest.indexOf("\n")) >= 0) {
      const line = rest.slice(0, index)
      rest = rest.slice(index + 1)

      if (line) {
        yield line
      }
    }
  }

  if (rest.trim()) {
    yield rest
  }
}

async function* parseEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<AgentEvent> {
  for await (const line of lines(body)) {
    yield JSON.parse(line) as AgentEvent
  }
}

/** Bot side of the worker API: talks HTTP to the isolated worker container. */
@injectable()
export class HttpAgentGateway implements AgentGateway {
  constructor(
    @inject("WorkerUrl") private readonly workerUrl: string,
    @inject("FetchImplementation")
    private readonly fetchImplementation: typeof fetch = fetch,
  ) {}

  async start(
    request: AgentRunRequest,
    signal: AbortSignal,
  ): Promise<AgentRunStart> {
    let response: Response

    try {
      response = await this.fetchImplementation(`${this.workerUrl}/run`, {
        method: "POST",
        body: JSON.stringify({
          mode: request.mode,
          prompt: request.prompt,
          maxBudgetUsd: request.maxBudgetUsd,
          ...(request.workspaceId ? { cloneId: request.workspaceId } : {}),
          ...(request.resumeSessionId
            ? { resumeId: request.resumeSessionId }
            : {}),
        }),
        signal,
      })
    } catch {
      return { status: "unavailable" }
    }

    if (response.status === 429) {
      return { status: "busy" }
    }

    if (!response.ok || !response.body) {
      return { status: "unavailable" }
    }

    return {
      status: "started",
      runId: response.headers.get("x-run-id"),
      events: parseEvents(response.body),
    }
  }

  async cancel(runId: string) {
    try {
      const response = await this.fetchImplementation(
        `${this.workerUrl}/cancel`,
        { method: "POST", body: JSON.stringify({ runId }) },
      )

      return response.ok
    } catch {
      return false
    }
  }
}
