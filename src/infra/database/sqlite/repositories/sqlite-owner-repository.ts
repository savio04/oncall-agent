import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { OwnerRepository } from "@/domain/owner/application/repositories/owner-repository"
import { Owner } from "@/domain/owner/enterprise/entities/owner"
import { OwnerRow, SqliteOwnerMapper } from "../mappers/sqlite-owner-mapper"

@injectable()
export class SqliteOwnerRepository implements OwnerRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async find() {
    const row = this.database
      .prepare("SELECT telegram_id, paired_at FROM owner WHERE id = 1")
      .get() as unknown as OwnerRow | undefined

    return row ? SqliteOwnerMapper.toDomain(row) : null
  }

  async create(owner: Owner) {
    const row = SqliteOwnerMapper.toPersistence(owner)

    this.database
      .prepare(
        "INSERT INTO owner (id, telegram_id, paired_at) VALUES (1, ?, ?)",
      )
      .run(row.telegram_id, row.paired_at)
  }
}
