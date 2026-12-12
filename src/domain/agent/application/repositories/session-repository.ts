import { Session } from "../../enterprise/entities/session"

export abstract class SessionRepository {
  abstract find(chatId: number, threadId: number): Promise<Session | null>
  /** Insert or replace the session of (chatId, threadId). */
  abstract save(session: Session): Promise<void>
  abstract delete(chatId: number, threadId: number): Promise<void>
}
