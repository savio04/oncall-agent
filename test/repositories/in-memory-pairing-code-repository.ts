import { PairingCodeRepository } from "@/domain/owner/application/repositories/pairing-code-repository"

export class InMemoryPairingCodeRepository implements PairingCodeRepository {
  items = new Map<string, Date | null>()

  async create(codeHash: string) {
    this.items.set(codeHash, null)
  }

  async consume(codeHash: string, usedAt: Date) {
    if (!this.items.has(codeHash) || this.items.get(codeHash) !== null) {
      return false
    }
    this.items.set(codeHash, usedAt)
    return true
  }
}
