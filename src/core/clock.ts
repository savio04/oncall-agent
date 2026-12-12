/** Injectable time source so use-cases stay deterministic in tests. */
export abstract class Clock {
  abstract now(): Date
}

export class SystemClock implements Clock {
  now() {
    return new Date()
  }
}
