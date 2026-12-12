import type { Context, MiddlewareFn } from "grammy"

/** Drops updates already seen (Telegram may redeliver); bounded LRU window. */
export function dedupUpdates(size = 1000): MiddlewareFn<Context> {
  const seen = new Set<number>()

  return async (context, next) => {
    const id = context.update.update_id

    if (seen.has(id)) return

    seen.add(id)

    if (seen.size > size) seen.delete(seen.values().next().value as number)

    await next()
  }
}
