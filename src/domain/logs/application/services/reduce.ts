// Volume reduction before reaching the model: filter, deduplicate, sample.

export type Level = "debug" | "info" | "warn" | "error" | "fatal"

const levelOrder: Level[] = ["debug", "info", "warn", "error", "fatal"]

const levelPatterns: [Level, RegExp][] = [
  ["fatal", /\b(fatal|critical|crit|panic)\b/i],
  ["error", /\b(error|err|exception|fail(ed|ure)?)\b/i],
  ["warn", /\b(warn(ing)?)\b/i],
  ["info", /\binfo\b/i],
  ["debug", /\b(debug|trace)\b/i],
]

export function lineLevel(line: string): Level | null {
  for (const [level, pattern] of levelPatterns) {
    if (pattern.test(line)) return level
  }

  return null
}

/**
 * Keeps lines with level >= min. Indented lines (stack traces) inherit the
 * level of the previous line; lines with no identifiable level are kept.
 */
export function filterLevel(lines: string[], min: Level): string[] {
  const minIndex = levelOrder.indexOf(min)
  let keep = true

  return lines.filter((line) => {
    if (!/^\s/.test(line)) {
      const level = lineLevel(line)

      keep = level === null || levelOrder.indexOf(level) >= minIndex
    }

    return keep
  })
}

const isoPrefix =
  /^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/

export function lineTimestamp(line: string): Date | null {
  const match = isoPrefix.exec(line)

  if (!match?.[1]) return null

  const date = new Date(
    match[1].includes("T") ? match[1] : match[1].replace(" ", "T"),
  )

  return Number.isNaN(date.getTime()) ? null : date
}

/** Keeps lines from `since`. Lines without a date follow the previous dated line. */
export function filterSince(lines: string[], since: Date): string[] {
  const output: string[] = []
  let inside = true

  for (const line of lines) {
    const timestamp = lineTimestamp(line)

    if (timestamp) inside = timestamp >= since

    if (inside) output.push(line)
  }

  return output
}

export interface LineGroup {
  /** first line of the group, as it appeared */
  example: string
  count: number
  firstLine: number
  lastLine: number
}

const groupKey = (line: string) =>
  line
    .replace(isoPrefix, "")
    .replace(/0x[0-9a-f]+|[0-9a-f]{8}-[0-9a-f-]{27}|\d+/gi, "#")
    .replace(/\s+/g, " ")
    .trim()

/** Groups equal lines ignoring date, numbers and ids; keeps first-seen order. */
export function dedup(lines: string[]): LineGroup[] {
  const groups = new Map<string, LineGroup>()

  lines.forEach((line, index) => {
    if (!line.trim()) return

    const key = groupKey(line)
    const group = groups.get(key)

    if (group) {
      group.count++
      group.lastLine = index
    } else {
      groups.set(key, {
        example: line,
        count: 1,
        firstLine: index,
        lastLine: index,
      })
    }
  })

  return [...groups.values()]
}

/** Over the limit, keeps the first and last items and reports how many were omitted. */
export function sample<T>(
  items: T[],
  limit: number,
): { items: T[]; omitted: number } {
  if (items.length <= limit) return { items, omitted: 0 }

  const head = Math.ceil(limit / 2)
  const tail = limit - head

  return {
    items: [...items.slice(0, head), ...(tail > 0 ? items.slice(-tail) : [])],
    omitted: items.length - limit,
  }
}
