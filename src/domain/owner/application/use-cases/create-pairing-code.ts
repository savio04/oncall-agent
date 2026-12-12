import { inject, injectable } from "tsyringe"
import { OwnerRepository } from "../repositories/owner-repository"
import { PairingCodeRepository } from "../repositories/pairing-code-repository"
import {
  generatePairingCode,
  hashPairingCode,
} from "../services/pairing-code-hasher"

export type CreatePairingCodeResult =
  { kind: "created"; code: string } | { kind: "already_paired" }

@injectable()
export class CreatePairingCodeUseCase {
  constructor(
    @inject("OwnerRepository")
    private readonly ownerRepository: OwnerRepository,
    @inject("PairingCodeRepository")
    private readonly pairingCodeRepository: PairingCodeRepository,
  ) {}

  /** Idempotent when already paired: generates nothing. */
  async execute(): Promise<CreatePairingCodeResult> {
    if (await this.ownerRepository.find()) return { kind: "already_paired" }

    const code = generatePairingCode()
    await this.pairingCodeRepository.create(hashPairingCode(code))

    return { kind: "created", code }
  }
}
