export abstract class SpendRepository {
  /** Adds `usd` to the total of the UTC day of `at`. */
  abstract add(usd: number, at: Date): Promise<void>
  /** Total spent on the UTC day of `at` (0 if none). */
  abstract totalForDay(at: Date): Promise<number>
}
