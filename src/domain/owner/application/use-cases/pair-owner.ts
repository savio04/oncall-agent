import { inject, injectable } from "tsyringe"
import { Clock } from "@/core/clock"
import { Owner } from "../../enterprise/entities/owner"
import { OwnerRepository } from "../repositories/owner-repository"
import { PairingCodeRepository } from "../repositories/pairing-code-repository"
import { hashPairingCode } from "../services/pairing-code-hasher"

@injectable()
export class PairOwnerUseCase {
  constructor(
    @inject("OwnerRepository")
    private readonly ownerRepository: OwnerRepository,
    @inject("PairingCodeRepository")
    private readonly pairingCodeRepository: PairingCodeRepository,
    @inject("Clock") private readonly clock: Clock,
  ) {}

  /** Consumes the code and sets the owner. False if an owner exists or the code is invalid/used. */
  async execute(input: { code: string; telegramId: number }) {
    if (await this.ownerRepository.find()) return false

    const now = this.clock.now()
    const consumed = await this.pairingCodeRepository.consume(
      hashPairingCode(input.code),
      now,
    )
    if (!consumed) return false

    await this.ownerRepository.create(
      Owner.create({ telegramId: input.telegramId, pairedAt: now }),
    )

    return true
  }
}
