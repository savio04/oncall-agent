import { z } from "zod"

// An empty variable counts as missing (docker compose passes "" when unset).
const empty = (value: unknown) => (value === "" ? undefined : value)
const text = z.preprocess(empty, z.string().optional())
const positiveNumber = (fallback: number) =>
  z.preprocess(empty, z.coerce.number().positive().default(fallback))

const logSource = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file"), path: z.string() }),
  z.object({ type: z.literal("journalctl"), unit: z.string() }),
  z.object({ type: z.literal("docker"), container: z.string() }),
])

const schema = z.object({
  // Secrets: each container receives only what it uses, so all are optional here.
  TELEGRAM_BOT_TOKEN: text,
  // LLM (worker only): provider, key, model and prices are validated by the worker at startup.
  LLM_PROVIDER: z.preprocess(empty, z.enum(["openai", "anthropic"]).optional()),
  LLM_API_KEY: text,
  LLM_MODEL: text,
  LLM_INPUT_PRICE_PER_MTOK_USD: z.preprocess(
    empty,
    z.coerce.number().nonnegative().optional(),
  ),
  LLM_OUTPUT_PRICE_PER_MTOK_USD: z.preprocess(
    empty,
    z.coerce.number().nonnegative().optional(),
  ),
  LLM_BASE_URL: text,
  // Where the worker keeps session histories.
  WORKER_DATA_DIR: z.preprocess(empty, z.string().default("/data")),
  GITHUB_TOKEN: text,
  GITHUB_REPO: z.preprocess(
    empty,
    z
      .string()
      .regex(/^[^/\s]+\/[^/\s]+$/, "use owner/repository")
      .optional(),
  ),
  // PR target branch and deploy workflow file name (without it, "Publish" only merges).
  GITHUB_BASE_BRANCH: z.preprocess(
    empty,
    z
      .string()
      .regex(/^[\w./-]+$/)
      .default("main"),
  ),
  DEPLOY_WORKFLOW: z.preprocess(
    empty,
    z
      .string()
      .regex(/^[\w.-]+\.ya?ml$/, "use the file name, e.g. deploy.yml")
      .optional(),
  ),

  DATA_DIR: z.preprocess(empty, z.string().default("./data")),
  REPO_PATH: text,
  // Where the bot creates fix clones (the worker only edits inside it).
  WORKSPACES_DIR: z.preprocess(empty, z.string().default("/workspaces")),
  // Command the agent may run in fix mode (optional, plain text).
  TEST_COMMAND: text,
  WORKER_URL: z.preprocess(empty, z.string().default("http://worker:8080")),
  LOGS_MCP_URL: z.preprocess(
    empty,
    z.string().default("http://logs-mcp:8081/mcp"),
  ),
  // Interface the worker and logs-mcp HTTP servers listen on (all-in-one mode uses loopback).
  BIND_HOST: z.preprocess(empty, z.string().default("0.0.0.0")),
  LOGS_MCP_PORT: positiveNumber(8081),
  WORKER_PORT: positiveNumber(8080),
  // Folder whose *.log files are exposed as sources (container path), e.g. pm2's logs.
  LOGS_DIR: text,
  // JSON: {"app":{"type":"file","path":"/logs/app.log"},"web":{"type":"docker","container":"web"}}
  LOG_SOURCES: z.preprocess(
    (value) =>
      value === "" || value === undefined
        ? {}
        : typeof value === "string"
          ? JSON.parse(value)
          : value,
    z.record(z.string(), logSource),
  ),

  MAX_BUDGET_PER_REQUEST_USD: positiveNumber(0.5),
  MAX_BUDGET_PER_DAY_USD: positiveNumber(5),
  REQUEST_TIMEOUT_MS: positiveNumber(300_000),
})

export type Config = z.infer<typeof schema>
export type LogSourceConfig = z.infer<typeof logSource>

export function parseEnv(env: Record<string, string | undefined>): Config {
  const result = schema.safeParse(env)

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")
    throw new Error(`Invalid configuration: ${problems}`)
  }

  return result.data
}

export const config = parseEnv(process.env)

/** Fails early, naming the variable, when a secret this service needs is missing. */
export function requireConfig<T>(value: T | undefined, name: string): T {
  if (value === undefined) {
    throw new Error(`Missing required variable: ${name}`)
  }

  return value
}
