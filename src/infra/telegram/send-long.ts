// Telegram limit: 4096 characters per message; we stay below it with some room.
export const telegramMessageLimit = 4000

const closeReserve = 4 // "\n```"
const maxLanguageInfo = 12 // longest reopened language (```ts)

/** Cuts `text` into pieces of up to `max` characters, never splitting a surrogate pair (emoji). */
function cut(text: string, max: number): string[] {
  const pieces: string[] = []
  let index = 0

  while (index < text.length) {
    let end = Math.min(index + max, text.length)

    if (end < text.length) {
      const code = text.charCodeAt(end - 1)
      if (code >= 0xd800 && code <= 0xdbff) end-- // do not leave half an emoji alone
    }

    pieces.push(text.slice(index, end))
    index = end
  }

  return pieces
}

/**
 * Splits a text into messages of up to `limit` characters, preferring to break
 * between lines. If the break falls inside a code block, the block is closed at
 * the end of the message and reopened (same language) in the next one, so every
 * message has balanced blocks.
 */
export function splitMessage(
  text: string,
  limit = telegramMessageLimit,
): string[] {
  const chunks: string[] = []
  let lines: string[] = []
  let size = 0 // length of lines.join("\n")
  let base = 0 // header lines (reopened block) that do not count as content
  let openBlock: string | null = null // language of the open code block

  const header = (info: string) => "```" + info
  // inside a block there must be room for the reopened header and the closing fence
  const maxPiece = () =>
    openBlock === null
      ? limit
      : Math.max(1, limit - closeReserve - (3 + maxLanguageInfo) - 1)

  const flush = () => {
    if (lines.length <= base) return
    chunks.push(lines.join("\n") + (openBlock === null ? "" : "\n```"))
    lines = openBlock === null ? [] : [header(openBlock)]
    base = lines.length
    size = lines.length ? lines[0]!.length : 0
  }

  for (const line of text.split("\n")) {
    const max = maxPiece()

    for (const piece of line.length > max ? cut(line, max) : [line]) {
      const total =
        size +
        (lines.length ? 1 : 0) +
        piece.length +
        (openBlock === null ? 0 : closeReserve)

      if (total > limit) flush()

      size += (lines.length ? 1 : 0) + piece.length
      lines.push(piece)

      const opens = /^```(\S*)/.exec(piece)

      if (openBlock === null && opens) {
        openBlock = (opens[1] ?? "").slice(0, maxLanguageInfo)
      } else if (openBlock !== null && /^```\s*$/.test(piece)) {
        openBlock = null
      }
    }
  }

  if (lines.length > base) {
    chunks.push(lines.join("\n") + (openBlock === null ? "" : "\n```"))
  }

  return chunks.filter((chunk) => chunk.trim().length > 0)
}

/** Sends the text in parts, in order; stops at the first failure. */
export async function sendLong(
  send: (text: string) => Promise<unknown>,
  text: string,
  limit = telegramMessageLimit,
) {
  for (const part of splitMessage(text, limit)) await send(part)
}
