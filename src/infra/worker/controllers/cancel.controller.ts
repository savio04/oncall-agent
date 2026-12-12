import { BaseController } from "@/core/base-controller"

import { cancelSchema } from "../schemas"
import { sendJson, WorkerContext } from "./context"

/** POST /cancel {runId}: aborts the claude process of a run. */
export class CancelController extends BaseController {
  constructor(private readonly runs: Map<string, AbortController>) {
    super()
  }

  async handle({ response, body }: WorkerContext) {
    const parsed = cancelSchema.safeParse(body)

    if (!parsed.success) {
      sendJson(response, 400, { error: "invalid body" })
      return
    }

    const abort = this.runs.get(parsed.data.runId)

    if (!abort) {
      sendJson(response, 404, { error: "run not found" })
      return
    }

    abort.abort()
    sendJson(response, 200, { cancelled: true })
  }
}
