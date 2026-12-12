import { describe, expect, it } from "vitest"
import { parseEnv, requireConfig } from "@/infra/env/env"

describe("parseEnv", () => {
  it("applies default limits when nothing is set", () => {
    const config = parseEnv({})
    expect(config.MAX_BUDGET_PER_REQUEST_USD).toBe(0.5)
    expect(config.MAX_BUDGET_PER_DAY_USD).toBe(5)
    expect(config.TELEGRAM_BOT_TOKEN).toBeUndefined()
  })

  it("reads numbers and strings from the environment", () => {
    const config = parseEnv({
      TELEGRAM_BOT_TOKEN: "123:abc",
      MAX_BUDGET_PER_DAY_USD: "12.5",
      GITHUB_REPO: "acme/site",
    })
    expect(config.TELEGRAM_BOT_TOKEN).toBe("123:abc")
    expect(config.MAX_BUDGET_PER_DAY_USD).toBe(12.5)
    expect(config.GITHUB_REPO).toBe("acme/site")
  })

  it("WORKSPACES_DIR defaults to /workspaces and TEST_COMMAND is optional", () => {
    const config = parseEnv({ TEST_COMMAND: "" })
    expect(config.WORKSPACES_DIR).toBe("/workspaces")
    expect(config.TEST_COMMAND).toBeUndefined()
    const other = parseEnv({ WORKSPACES_DIR: "/w", TEST_COMMAND: "pnpm test" })
    expect(other.WORKSPACES_DIR).toBe("/w")
    expect(other.TEST_COMMAND).toBe("pnpm test")
  })

  it("treats an empty variable as missing", () => {
    const config = parseEnv({
      LLM_API_KEY: "",
      LLM_INPUT_PRICE_PER_MTOK_USD: "",
      MAX_BUDGET_PER_REQUEST_USD: "",
    })
    expect(config.LLM_API_KEY).toBeUndefined()
    expect(config.LLM_INPUT_PRICE_PER_MTOK_USD).toBeUndefined()
    expect(config.MAX_BUDGET_PER_REQUEST_USD).toBe(0.5)
  })

  it("rejects invalid, negative or malformed values", () => {
    expect(() => parseEnv({ MAX_BUDGET_PER_DAY_USD: "abc" })).toThrow(
      /Invalid configuration/,
    )
    expect(() => parseEnv({ MAX_BUDGET_PER_REQUEST_USD: "-1" })).toThrow(
      /Invalid configuration/,
    )
    expect(() => parseEnv({ GITHUB_REPO: "just-a-name" })).toThrow(
      /owner\/repository/,
    )
  })
})

describe("LLM_*", () => {
  it("are all optional (each process validates what it uses); WORKER_DATA_DIR defaults to /data", () => {
    const config = parseEnv({})
    expect(config.LLM_PROVIDER).toBeUndefined()
    expect(config.LLM_MODEL).toBeUndefined()
    expect(config.LLM_BASE_URL).toBeUndefined()
    expect(config.WORKER_DATA_DIR).toBe("/data")
  })

  it("reads provider, key, model, prices and base URL", () => {
    const config = parseEnv({
      LLM_PROVIDER: "anthropic",
      LLM_API_KEY: "k",
      LLM_MODEL: "m",
      LLM_INPUT_PRICE_PER_MTOK_USD: "3",
      LLM_OUTPUT_PRICE_PER_MTOK_USD: "15.5",
      LLM_BASE_URL: "http://localhost:1",
      WORKER_DATA_DIR: "/d",
    })
    expect(config.LLM_PROVIDER).toBe("anthropic")
    expect(config.LLM_INPUT_PRICE_PER_MTOK_USD).toBe(3)
    expect(config.LLM_OUTPUT_PRICE_PER_MTOK_USD).toBe(15.5)
    expect(config.LLM_BASE_URL).toBe("http://localhost:1")
    expect(config.WORKER_DATA_DIR).toBe("/d")
  })

  it("rejects an unknown provider and a negative or malformed price", () => {
    expect(() => parseEnv({ LLM_PROVIDER: "gemini" })).toThrow(
      /Invalid configuration/,
    )
    expect(() => parseEnv({ LLM_INPUT_PRICE_PER_MTOK_USD: "-1" })).toThrow(
      /Invalid configuration/,
    )
    expect(() => parseEnv({ LLM_OUTPUT_PRICE_PER_MTOK_USD: "abc" })).toThrow(
      /Invalid configuration/,
    )
  })
})

describe("LOG_SOURCES", () => {
  it("reads JSON sources and accepts absence", () => {
    expect(parseEnv({}).LOG_SOURCES).toEqual({})
    const config = parseEnv({
      LOG_SOURCES: '{"app":{"type":"file","path":"/logs/app.log"}}',
    })
    expect(config.LOG_SOURCES.app).toEqual({
      type: "file",
      path: "/logs/app.log",
    })
  })

  it("rejects an unknown type", () => {
    expect(() => parseEnv({ LOG_SOURCES: '{"x":{"type":"ftp"}}' })).toThrow(
      /Invalid configuration/,
    )
  })
})

describe("requireConfig", () => {
  it("returns the value and names the variable when missing", () => {
    expect(requireConfig("x", "A")).toBe("x")
    expect(() => requireConfig(undefined, "TELEGRAM_BOT_TOKEN")).toThrow(
      /TELEGRAM_BOT_TOKEN/,
    )
  })
})

describe("LOGS_DIR", () => {
  it("is optional and read as text", () => {
    expect(parseEnv({}).LOGS_DIR).toBeUndefined()
    expect(parseEnv({ LOGS_DIR: "" }).LOGS_DIR).toBeUndefined()
    expect(parseEnv({ LOGS_DIR: "/logs" }).LOGS_DIR).toBe("/logs")
  })
})
