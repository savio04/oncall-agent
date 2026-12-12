import type { DatabaseSync } from "node:sqlite"
import { inject, injectable } from "tsyringe"
import { SpendRepository } from "@/domain/agent/application/repositories/spend-repository"

const day = (at: Date) => at.toISOString().slice(0, 10)

@injectable()
export class SqliteSpendRepository implements SpendRepository {
  constructor(@inject("Database") private readonly database: DatabaseSync) {}

  async add(usd: number, at: Date) {
    this.database
      .prepare(
        "INSERT INTO spend (date, usd) VALUES (?, ?) ON CONFLICT(date) DO UPDATE SET usd = usd + excluded.usd",
      )
      .run(day(at), usd)
  }

  async totalForDay(at: Date) {
    const row = this.database
      .prepare("SELECT usd FROM spend WHERE date = ?")
      .get(day(at)) as { usd: number } | undefined

    return row?.usd ?? 0
  }
}
