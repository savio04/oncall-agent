import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { SessionRepository } from "@/domain/agent/application/repositories/session-repository"
import { Session } from "@/domain/agent/enterprise/entities/session"
import {
  SessionRow,
  SqliteSessionMapper,
} from "../mappers/sqlite-session-mapper"

@injectable()
export class SqliteSessionRepository implements SessionRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async find(chatId: number, threadId: number) {
    const row = this.database
      .prepare("SELECT * FROM sessions WHERE chat_id = ? AND thread_id = ?")
      .get(chatId, threadId) as unknown as SessionRow | undefined

    return row ? SqliteSessionMapper.toDomain(row) : null
  }

  async save(session: Session) {
    const row = SqliteSessionMapper.toPersistence(session)

    this.database
      .prepare(
        `INSERT INTO sessions (chat_id, thread_id, claude_session_id, mode, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat_id, thread_id) DO UPDATE SET claude_session_id = excluded.claude_session_id,
           mode = excluded.mode, updated_at = excluded.updated_at`,
      )
      .run(
        row.chat_id,
        row.thread_id,
        row.claude_session_id,
        row.mode,
        row.updated_at,
      )
  }

  async delete(chatId: number, threadId: number) {
    this.database
      .prepare("DELETE FROM sessions WHERE chat_id = ? AND thread_id = ?")
      .run(chatId, threadId)
  }
}
