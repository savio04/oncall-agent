import { execFileSync, spawnSync } from "node:child_process"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

// Runs the real install.sh with fake `curl` and `docker` on PATH: no network, no containers.
let directory: string
let bin: string
let project: string
let log: string
const telegramToken = "123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0"
const anthropicKey = "sk-ant-secret-123"

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "oncall-agent-install-"))
  bin = join(directory, "bin")
  project = join(directory, "proj")
  log = join(directory, "calls.log")
  mkdirSync(bin)
  mkdirSync(project)
  mkdirSync(join(directory, "repo"))
  mkdirSync(join(directory, "logs"))
  copyFileSync(
    resolve(process.cwd(), "install.sh"),
    join(project, "install.sh"),
  )
  chmodSync(join(project, "install.sh"), 0o755)
  // fake curl: reads the config from stdin, logs the URL (no secrets) and answers according to FAIL_ON
  writeFileSync(
    join(bin, "curl"),
    `#!/usr/bin/env bash
cfg=$(cat)
echo "$cfg" | grep -o 'url = "[^"]*"' | sed -E 's#bot[0-9]+:[A-Za-z0-9_-]+#bot<token>#' >> "${log}"
echo "ARGV: $*" >> "${log}.argv"
case "$cfg" in *"$FAIL_ON"*) [ -n "$FAIL_ON" ] && { printf 401; exit 0; };; esac
printf 200
`,
  )
  writeFileSync(
    join(bin, "docker"),
    `#!/usr/bin/env bash
echo "docker $*" >> "${log}"
if [ "$1 $2" = "compose exec" ]; then
  [ -f "${directory}/paired" ] && echo ALREADY_PAIRED || echo "CODE abc123def4"
fi
`,
  )
  chmodSync(join(bin, "curl"), 0o755)
  chmodSync(join(bin, "docker"), 0o755)
})

afterEach(() => rmSync(directory, { recursive: true, force: true }))

const run = (variables: Record<string, string> = {}) =>
  spawnSync("bash", ["./install.sh"], {
    cwd: project,
    encoding: "utf8",
    input: "",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: directory,
      FAIL_ON: "",
      TELEGRAM_BOT_TOKEN: telegramToken,
      ANTHROPIC_API_KEY: anthropicKey,
      REPO_HOST_PATH: join(directory, "repo"),
      LOGS_HOST_DIR: join(directory, "logs"),
      ...variables,
    },
  })
const calls = () => (existsSync(log) ? readFileSync(log, "utf8") : "")
const envFile = () => join(project, ".env")

describe("install.sh", () => {
  it("valid credentials: writes .env 0600, starts compose and shows the pairing code", () => {
    const result = run()

    expect(result.status, result.stderr).toBe(0)
    expect((statSync(envFile()).mode & 0o777).toString(8)).toBe("600")
    expect(readFileSync(envFile(), "utf8")).toContain(
      `TELEGRAM_BOT_TOKEN=${telegramToken}`,
    )
    expect(calls()).toContain("api.telegram.org/bot<token>/getMe")
    expect(calls()).toContain("api.anthropic.com/v1/models")
    expect(calls()).toContain("docker compose up -d --build --wait")
    expect(calls()).toContain(
      "docker compose exec -T bot node dist/main/pair.js",
    )
    expect(result.stdout).toContain("/start abc123def4")
  })

  it("never puts secrets in process argv (curl gets everything on stdin)", () => {
    run()
    const argv = readFileSync(`${log}.argv`, "utf8")

    expect(argv).not.toContain(telegramToken)
    expect(argv).not.toContain(anthropicKey)
  })

  it.each([
    ["Telegram", telegramToken],
    ["Anthropic", anthropicKey],
  ])(
    "invalid %s credential: aborts naming it, writes no .env, starts nothing",
    (name, failing) => {
      const result = run({ FAIL_ON: failing })

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain(name)
      expect(existsSync(envFile())).toBe(false)
      expect(calls()).not.toContain("docker compose up")
    },
  )

  it("invalid on a re-run: does not overwrite the existing .env", () => {
    expect(run().status).toBe(0)
    const before = readFileSync(envFile(), "utf8")
    const result = run({ ANTHROPIC_API_KEY: "sk-new", FAIL_ON: "sk-new" })

    expect(result.status).not.toBe(0)
    expect(readFileSync(envFile(), "utf8")).toBe(before)
  })

  it("is idempotent: re-running without variables reuses .env; with a paired owner it prints no code", () => {
    expect(run().status).toBe(0)
    writeFileSync(join(directory, "paired"), "")
    const result = run({
      TELEGRAM_BOT_TOKEN: "",
      ANTHROPIC_API_KEY: "",
      REPO_HOST_PATH: "",
      LOGS_HOST_DIR: "",
    })

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("already has an owner")
    expect(result.stdout).not.toContain("/start")
    expect(readFileSync(envFile(), "utf8")).toContain(
      `ANTHROPIC_API_KEY=${anthropicKey}`,
    )
  })

  it("rejects missing folders and line breaks in secrets before any call", () => {
    expect(run({ REPO_HOST_PATH: "/does/not/exist" }).status).not.toBe(0)
    expect(run({ ANTHROPIC_API_KEY: "a\nb" }).status).not.toBe(0)
    expect(calls()).toBe("")
  })

  it("GitHub is optional: validates with repo and token; without them it does not call GitHub", () => {
    run()
    expect(calls()).not.toContain("api.github.com")
    rmSync(envFile())
    const result = run({ GITHUB_REPO: "owner/name", GITHUB_TOKEN: "ghp_x" })

    expect(result.status, result.stderr).toBe(0)
    expect(calls()).toContain("api.github.com/repos/owner/name")
    expect(readFileSync(envFile(), "utf8")).toContain("GITHUB_REPO=owner/name")
  })

  it("bash -n: valid syntax", () => {
    execFileSync("bash", ["-n", join(project, "install.sh")])
  })
})
