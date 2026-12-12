import { createServer, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"

export interface RecordedRequest {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
  rawBody: string
}

export interface FakeReply {
  status?: number
  body: unknown
  headers?: Record<string, string>
}

/** Local HTTP server standing in for the OpenAI / Anthropic API (no network). */
export async function startFakeLlmServer(
  handler: (
    request: RecordedRequest,
    index: number,
  ) => FakeReply | Promise<FakeReply>,
) {
  const requests: RecordedRequest[] = []
  const server = createServer((incoming, outgoing) => {
    let raw = ""

    incoming.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")))
    incoming.on("end", async () => {
      let body: unknown = null

      try {
        body = JSON.parse(raw)
      } catch {
        // keep null
      }

      const recorded: RecordedRequest = {
        method: incoming.method ?? "",
        url: incoming.url ?? "",
        headers: incoming.headers,
        body,
        rawBody: raw,
      }
      requests.push(recorded)

      const reply = await handler(recorded, requests.length - 1)

      outgoing.writeHead(reply.status ?? 200, {
        "content-type": "application/json",
        ...reply.headers,
      })
      outgoing.end(
        typeof reply.body === "string"
          ? reply.body
          : JSON.stringify(reply.body),
      )
    })
  })

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

export const openAiReply = (
  message: Record<string, unknown>,
  finish = "stop",
) => ({
  body: {
    choices: [
      { finish_reason: finish, message: { role: "assistant", ...message } },
    ],
    usage: { prompt_tokens: 100, completion_tokens: 50 },
  },
})

export const anthropicReply = (
  content: Record<string, unknown>[],
  stopReason = "end_turn",
) => ({
  body: {
    content,
    stop_reason: stopReason,
    usage: { input_tokens: 100, output_tokens: 50 },
  },
})
