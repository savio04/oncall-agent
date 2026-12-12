import { AgentMode } from "@/core/constants"
import { Session } from "@/domain/agent/enterprise/entities/session"

export interface SessionRow {
  chat_id: number
  thread_id: number
  claude_session_id: string
  mode: AgentMode
  updated_at: string
}

export class SqliteSessionMapper {
  static toDomain(row: SessionRow) {
    return Session.create({
      chatId: row.chat_id,
      threadId: row.thread_id,
      claudeSessionId: row.claude_session_id,
      mode: row.mode,
      updatedAt: new Date(row.updated_at),
    })
  }

  static toPersistence(session: Session): SessionRow {
    return {
      chat_id: session.chatId,
      thread_id: session.threadId,
      claude_session_id: session.claudeSessionId,
      mode: session.mode,
      updated_at: session.updatedAt.toISOString(),
    }
  }
}
