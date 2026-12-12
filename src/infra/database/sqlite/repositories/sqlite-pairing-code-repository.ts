import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { PairingCodeRepository } from "@/domain/owner/application/repositories/pairing-code-repository"

@injectable()
export class SqlitePairingCodeRepository implements PairingCodeRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async create(codeHash: string) {
    this.database
      .prepare("INSERT INTO pairing_codes (hash) VALUES (?)")
      .run(codeHash)
  }

  async consume(codeHash: string, usedAt: Date) {
    const result = this.database
      .prepare(
        "UPDATE pairing_codes SET used_at = ? WHERE hash = ? AND used_at IS NULL",
      )
      .run(usedAt.toISOString(), codeHash)

    return result.changes === 1
  }
}
