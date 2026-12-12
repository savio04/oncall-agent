import { Owner } from "@/domain/owner/enterprise/entities/owner"

export interface OwnerRow {
  telegram_id: number
  paired_at: string
}

export class SqliteOwnerMapper {
  static toDomain(row: OwnerRow) {
    return Owner.create({
      telegramId: row.telegram_id,
      pairedAt: new Date(row.paired_at),
    })
  }

  static toPersistence(owner: Owner): OwnerRow {
    return {
      telegram_id: owner.telegramId,
      paired_at: owner.pairedAt.toISOString(),
    }
  }
}
