import { Entity } from "@/core/entity"

export interface OwnerProps {
  telegramId: number
  pairedAt: Date
}

/** The single Telegram account allowed to talk to the bot. */
export class Owner extends Entity<OwnerProps> {
  static create(props: OwnerProps) {
    return new Owner(props, String(props.telegramId))
  }

  get telegramId() {
    return this.props.telegramId
  }

  get pairedAt() {
    return this.props.pairedAt
  }
}
