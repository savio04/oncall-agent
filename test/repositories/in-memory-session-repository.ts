import { Session } from "@/domain/agent/enterprise/entities/session"
import { SessionRepository } from "@/domain/agent/application/repositories/session-repository"

export class InMemorySessionRepository implements SessionRepository {
  items = new Map<string, Session>()

  async find(chatId: number, threadId: number) {
    return this.items.get(`${chatId}:${threadId}`) ?? null
  }

  async save(session: Session) {
    this.items.set(session.id, session)
  }

  async delete(chatId: number, threadId: number) {
    this.items.delete(`${chatId}:${threadId}`)
  }
}
