import { createServer, Server } from "node:http"

import { readJsonBody } from "@/infra/http/read-json-body"

import { CancelController } from "./controllers/cancel.controller"
import { sendJson } from "./controllers/context"
import { RunController } from "./controllers/run.controller"
import { WorkerOptions } from "./worker-options"

/**
 * Worker internal API (compose network only).
 *  POST /run    {mode, prompt, cloneId? (fix), resumeId?} -> NDJSON of events; run id in the X-Run-Id header
 *  POST /cancel {runId}
 *  GET  /healthz
 */
export function createWorkerServer(options: WorkerOptions): Server {
  const runs = new Map<string, AbortController>()
  const runController = new RunController(options, runs)
  const cancelController = new CancelController(runs)

  return createServer(async (request, response) => {
    const path = (request.url ?? "").split("?")[0]

    try {
      if (request.method === "GET" && path === "/healthz") {
        response.writeHead(200).end("ok")
        return
      }

      if (request.method === "POST" && path === "/cancel") {
        await cancelController.handle({
          request,
          response,
          body: await readJsonBody(request),
        })
        return
      }

      if (request.method === "POST" && path === "/run") {
        await runController.handle({
          request,
          response,
          body: await readJsonBody(request),
        })
        return
      }

      response.writeHead(404).end()
    } catch {
      if (!response.headersSent) {
        sendJson(response, 400, { error: "invalid request" })
      } else if (!response.writableEnded) {
        response.end()
      }
    }
  })
}
