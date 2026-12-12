import { Entity } from "@/core/entity"
import { AgentMode } from "@/core/constants"

export interface SessionProps {
  chatId: number
  /** Telegram topic; 0 when the chat does not use topics. */
  threadId: number
  claudeSessionId: string
  mode: AgentMode
  updatedAt: Date
}

/** One Claude session per (chat, topic). */
export class Session extends Entity<SessionProps> {
  static create(props: SessionProps) {
    return new Session(props, `${props.chatId}:${props.threadId}`)
  }

  get chatId() {
    return this.props.chatId
  }
  get threadId() {
    return this.props.threadId
  }
  get claudeSessionId() {
    return this.props.claudeSessionId
  }
  get mode() {
    return this.props.mode
  }
  get updatedAt() {
    return this.props.updatedAt
  }
}
