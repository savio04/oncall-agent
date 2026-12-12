import type { IncomingMessage, ServerResponse } from "node:http"

export interface WorkerContext {
  request: IncomingMessage
  response: ServerResponse
  /** Parsed JSON body. */
  body: unknown
}

export const sendJson = (
  response: ServerResponse,
  status: number,
  body: unknown,
) =>
  response
    .writeHead(status, { "Content-Type": "application/json" })
    .end(JSON.stringify(body))
