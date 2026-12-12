import pino from "pino"

/**
 * Process logger. Never log tokens, API keys or raw log lines: pass anything
 * that may contain user data through `mask()` first.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: ["*.token", "*.apiKey", "*.authorization"],
})
