import { SpendRepository } from "@/domain/agent/application/repositories/spend-repository"

const day = (at: Date) => at.toISOString().slice(0, 10)

export class InMemorySpendRepository implements SpendRepository {
  items = new Map<string, number>()

  async add(usd: number, at: Date) {
    this.items.set(day(at), (this.items.get(day(at)) ?? 0) + usd)
  }

  async totalForDay(at: Date) {
    return this.items.get(day(at)) ?? 0
  }
}
