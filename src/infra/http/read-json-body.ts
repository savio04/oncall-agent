import type { IncomingMessage } from "node:http"

const maxBodyBytes = 256 * 1024

/** Reads and parses a JSON request body, with a size limit. */
export function readJsonBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let total = 0

    request.on("data", (chunk: Buffer) => {
      total += chunk.length

      if (total > maxBodyBytes) {
        reject(new Error("body too large"))
        request.destroy()
        return
      }

      parts.push(chunk)
    })
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString("utf8")))
      } catch (error) {
        reject(error)
      }
    })
    request.on("error", reject)
  })
}
