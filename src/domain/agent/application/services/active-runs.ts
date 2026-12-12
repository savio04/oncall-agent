export interface ActiveRun {
  /** Worker-side run id; null until the worker answers. */
  runId: string | null
  abort: AbortController
}

const keyOf = (chatId: number, threadId: number) => `${chatId}:${threadId}`

/** In-memory registry of the active run per (chat, thread). */
export class ActiveRuns {
  private readonly runs = new Map<string, ActiveRun>()

  isActive(chatId: number, threadId: number) {
    return this.runs.has(keyOf(chatId, threadId))
  }

  get(chatId: number, threadId: number) {
    return this.runs.get(keyOf(chatId, threadId)) ?? null
  }

  /** Registers a run; null when the thread already has one. */
  begin(chatId: number, threadId: number): ActiveRun | null {
    if (this.isActive(chatId, threadId)) {
      return null
    }

    const run: ActiveRun = { runId: null, abort: new AbortController() }
    this.runs.set(keyOf(chatId, threadId), run)

    return run
  }

  end(chatId: number, threadId: number) {
    this.runs.delete(keyOf(chatId, threadId))
  }
}
