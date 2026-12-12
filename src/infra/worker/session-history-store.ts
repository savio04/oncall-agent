import { randomUUID } from "node:crypto"
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

import { AppError } from "@/core/errors/app-error"
import { agentErrorCodes } from "@/domain/agent/application/agent-error-codes"
import { LlmMessage } from "@/domain/agent/application/gateways/llm-provider"
import { SessionHistoryStore } from "@/domain/agent/application/gateways/session-history-store"

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const maxBytes = 1_000_000
const omitted = "[omitted: history size limit]"

/**
 * Keeps the file under `maxBytes` by blanking the OLDEST tool results first
 * (the model keeps its own text and calls, which is the useful narrative).
 */
export function capHistory(messages: LlmMessage[]): LlmMessage[] {
  const copy: LlmMessage[] = structuredClone(messages)
  const size = () => Buffer.byteLength(JSON.stringify(copy))

  for (const message of copy) {
    if (size() <= maxBytes) break

    if (message.role === "tool") {
      for (const result of message.results) {
        result.content = omitted
      }
    }
  }

  return copy
}

/** Session histories as `<dir>/sessions/<uuid>.json`, written atomically. */
export class FileSessionHistoryStore implements SessionHistoryStore {
  private readonly directory: string

  constructor(dataDirectory: string) {
    this.directory = join(dataDirectory, "sessions")
  }

  private file(sessionId: string) {
    if (!uuid.test(sessionId)) {
      throw new AppError("Invalid session id", agentErrorCodes.invalidSessionId)
    }

    return join(this.directory, `${sessionId.toLowerCase()}.json`)
  }

  async load(sessionId: string): Promise<LlmMessage[] | null> {
    try {
      const parsed: unknown = JSON.parse(
        readFileSync(this.file(sessionId), "utf8"),
      )

      return Array.isArray(parsed) ? (parsed as LlmMessage[]) : null
    } catch (error) {
      if (error instanceof AppError) throw error

      return null
    }
  }

  async save(sessionId: string, messages: LlmMessage[]): Promise<void> {
    const target = this.file(sessionId)
    const temporary = `${target}.${randomUUID()}.tmp`

    mkdirSync(this.directory, { recursive: true })

    try {
      writeFileSync(temporary, JSON.stringify(capHistory(messages)), {
        mode: 0o600,
      })
      renameSync(temporary, target)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
  }
}
