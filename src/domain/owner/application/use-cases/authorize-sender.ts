import { inject, injectable } from "tsyringe"
import { OwnerRepository } from "../repositories/owner-repository"
import { PairingAttempts } from "../services/pairing-attempts"
import { PairOwnerUseCase } from "./pair-owner"

export interface IncomingMessage {
  fromId: number
  chatType: "private" | "group" | "supergroup" | "channel"
  text?: string
}

/** `ignore` = do not answer anything (not even to say the bot exists). */
export type AuthorizeSenderResult =
  { kind: "ignore" } | { kind: "paired" } | { kind: "owner" }

const startCommand = /^\/start(?:@\w+)?\s+([0-9a-f]{10})\s*$/i

/**
 * Entry gate of the bot. Only the paired owner passes; anyone else is silently
 * ignored. Pairing requires a private chat and a one-time code; repeated
 * failures lock pairing until restart.
 */
@injectable()
export class AuthorizeSenderUseCase {
  constructor(
    @inject("OwnerRepository")
    private readonly ownerRepository: OwnerRepository,
    private readonly pairOwner: PairOwnerUseCase,
    @inject("PairingAttempts") private readonly attempts: PairingAttempts,
  ) {}

  async execute(message: IncomingMessage): Promise<AuthorizeSenderResult> {
    const owner = await this.ownerRepository.find()
    if (owner) {
      return owner.telegramId === message.fromId
        ? { kind: "owner" }
        : { kind: "ignore" }
    }

    // no owner yet: only a valid private "/start <code>" is accepted
    if (message.chatType !== "private" || this.attempts.locked) {
      return { kind: "ignore" }
    }
    const code = startCommand.exec(message.text ?? "")?.[1]
    if (!code) return { kind: "ignore" }

    const paired = await this.pairOwner.execute({
      code: code.toLowerCase(),
      telegramId: message.fromId,
    })
    if (paired) return { kind: "paired" }

    this.attempts.recordFailure()

    return { kind: "ignore" }
  }
}
