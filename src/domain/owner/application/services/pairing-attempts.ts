/**
 * Counts failed pairing attempts. Once `maxFailures` is reached, pairing stays
 * locked until the process restarts (held as a singleton).
 */
export class PairingAttempts {
  private failures = 0

  constructor(private readonly maxFailures = 10) {}

  get locked() {
    return this.failures >= this.maxFailures
  }

  recordFailure() {
    this.failures++
  }
}
