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
  symlinkSync,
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
const llmKey = "sk-secret-llm-123"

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

const run = (variables: Record<string, string> = {}, args: string[] = []) =>
  spawnSync("bash", ["./install.sh", ...args], {
    cwd: project,
    encoding: "utf8",
    input: "",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: directory,
      FAIL_ON: "",
      TELEGRAM_BOT_TOKEN: telegramToken,
      LLM_PROVIDER: "openai",
      LLM_API_KEY: llmKey,
      LLM_MODEL: "gpt-4.1",
      LLM_INPUT_PRICE_PER_MTOK_USD: "2",
      LLM_OUTPUT_PRICE_PER_MTOK_USD: "8",
      REPO_HOST_PATH: join(directory, "repo"),
      LOGS_HOST_DIR: join(directory, "logs"),
      ...variables,
    },
  })
const calls = () => (existsSync(log) ? readFileSync(log, "utf8") : "")
const envFile = () => join(project, ".env")
const draftFile = () => join(project, ".env.draft")
const fakeLocalTools = (nodeVersion = "v26.1.0") => {
  writeFileSync(join(bin, "node"), `#!/usr/bin/env bash\necho ${nodeVersion}\n`)
  writeFileSync(join(bin, "pnpm"), "#!/usr/bin/env bash\nexit 0\n")
  chmodSync(join(bin, "node"), 0o755)
  chmodSync(join(bin, "pnpm"), 0o755)
}
// PATH with only the basic tools (no real docker, node or pnpm), plus the fakes in `bin`
const limitedPath = () => {
  const tools = join(directory, "tools")
  mkdirSync(tools, { recursive: true })
  for (const tool of "bash env awk sed grep tee mktemp chmod mv rm cat stat id tr ls dirname seq sleep chown".split(
    " ",
  )) {
    const found = spawnSync("bash", ["-c", `command -v ${tool}`], {
      encoding: "utf8",
    }).stdout.trim()
    if (found && !existsSync(join(tools, tool)))
      symlinkSync(found, join(tools, tool))
  }
  return `${bin}:${tools}`
}
// bash -c with the helpers of install.sh loaded but main not run
const helper = (code: string, stdin = "") =>
  spawnSync("bash", ["-c", `source ./install.sh\n${code}`], {
    cwd: project,
    encoding: "utf8",
    input: stdin,
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: directory },
  })

describe("install.sh", () => {
  it("valid credentials: writes .env 0600, starts compose and shows the pairing code", () => {
    const result = run()

    expect(result.status, result.stderr).toBe(0)
    expect((statSync(envFile()).mode & 0o777).toString(8)).toBe("600")
    expect(readFileSync(envFile(), "utf8")).toContain(
      `TELEGRAM_BOT_TOKEN=${telegramToken}`,
    )
    expect(calls()).toContain("api.telegram.org/bot<token>/getMe")
    expect(calls()).toContain("api.openai.com/v1/models")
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
    expect(argv).not.toContain(llmKey)
  })

  it.each([
    ["Telegram", telegramToken],
    ["OpenAI", llmKey],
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
    const result = run({ LLM_API_KEY: "sk-new", FAIL_ON: "sk-new" })

    expect(result.status).not.toBe(0)
    expect(readFileSync(envFile(), "utf8")).toBe(before)
  })

  it("is idempotent: re-running without variables reuses .env; with a paired owner it prints no code", () => {
    expect(run().status).toBe(0)
    writeFileSync(join(directory, "paired"), "")
    const result = run({
      TELEGRAM_BOT_TOKEN: "",
      LLM_PROVIDER: "",
      LLM_API_KEY: "",
      LLM_MODEL: "",
      LLM_INPUT_PRICE_PER_MTOK_USD: "",
      LLM_OUTPUT_PRICE_PER_MTOK_USD: "",
      REPO_HOST_PATH: "",
      LOGS_HOST_DIR: "",
    })

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("already has an owner")
    expect(result.stdout).not.toContain("/start")
    expect(readFileSync(envFile(), "utf8")).toContain(`LLM_API_KEY=${llmKey}`)
  })

  it("reads a .env copied from .env.example: inline comments are not part of the values", () => {
    copyFileSync(resolve(process.cwd(), ".env.example"), envFile())
    const result = run()
    const written = readFileSync(envFile(), "utf8")

    expect(result.status, result.stderr).toBe(0)
    expect(written).not.toMatch(/#/)
    expect(written).toContain(`REPO_HOST_PATH=${join(directory, "repo")}`)
    expect(written).not.toContain("GITHUB_REPO=")
  })

  it("an inline comment after a value is dropped, not kept in the variable", () => {
    writeFileSync(
      envFile(),
      `LLM_MODEL=gpt-4.1   # the model\nGITHUB_BASE_BRANCH=develop # target\n`,
    )
    expect(run().status).toBe(0)
    const written = readFileSync(envFile(), "utf8")
    expect(written).toContain("LLM_MODEL=gpt-4.1\n")
    expect(written).toContain("GITHUB_BASE_BRANCH=develop\n")
  })

  it("openai flow: validates with Bearer on /v1/models and writes the LLM_* variables only", () => {
    const result = run()
    const written = readFileSync(envFile(), "utf8")

    expect(result.status, result.stderr).toBe(0)
    expect(calls()).not.toContain("api.anthropic.com")
    expect(written).toContain("LLM_PROVIDER=openai")
    expect(written).toContain("LLM_MODEL=gpt-4.1")
    expect(written).toContain("LLM_INPUT_PRICE_PER_MTOK_USD=2")
    expect(written).toContain("LLM_OUTPUT_PRICE_PER_MTOK_USD=8")
    expect(written).not.toMatch(/ANTHROPIC_API_KEY|CLAUDE_MODEL/)
  })

  it("anthropic flow: validates against the Anthropic API and accepts the option number", () => {
    const result = run({
      LLM_PROVIDER: "2",
      LLM_MODEL: "claude-sonnet-5-5",
      LLM_INPUT_PRICE_PER_MTOK_USD: "3.5",
    })

    expect(result.status, result.stderr).toBe(0)
    expect(calls()).toContain("api.anthropic.com/v1/models")
    expect(calls()).not.toContain("api.openai.com")
    expect(readFileSync(envFile(), "utf8")).toContain("LLM_PROVIDER=anthropic")
  })

  it("invalid provider: aborts before any call and writes nothing", () => {
    const result = run({ LLM_PROVIDER: "gemini" })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("LLM_PROVIDER")
    expect(existsSync(envFile())).toBe(false)
    expect(calls()).toBe("")
  })

  it.each([
    ["zero", "0", "LLM_INPUT_PRICE_PER_MTOK_USD"],
    ["not a number", "abc", "LLM_INPUT_PRICE_PER_MTOK_USD"],
    ["negative", "-1", "LLM_INPUT_PRICE_PER_MTOK_USD"],
  ])(
    "%s price when set: aborts before any call and writes nothing",
    (_n, price, name) => {
      const result = run({ [name]: price })

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain(name)
      expect(existsSync(envFile())).toBe(false)
      expect(calls()).toBe("")
    },
  )

  it("prices are optional: without them the install succeeds and writes none", () => {
    const result = run({
      LLM_INPUT_PRICE_PER_MTOK_USD: "",
      LLM_OUTPUT_PRICE_PER_MTOK_USD: "",
    })

    expect(result.status, result.stderr).toBe(0)
    expect(readFileSync(envFile(), "utf8")).not.toMatch(/PRICE_PER_MTOK_USD=\S/)
  })

  it("openai default model suggestion is gpt-5.4-mini", () => {
    expect(helper("V[LLM_PROVIDER]=openai; model_hint").stdout.trim()).toBe(
      "gpt-5.4-mini",
    )
    expect(helper("V[LLM_PROVIDER]=anthropic; model_hint").stdout.trim()).toBe(
      "claude-sonnet-5-5",
    )
  })

  it("missing model in non-interactive mode: aborts naming LLM_MODEL", () => {
    const result = run({ LLM_MODEL: "" })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("LLM_MODEL")
    expect(existsSync(envFile())).toBe(false)
  })

  it("bad LLM key aborts naming the provider and writes nothing", () => {
    const result = run({
      LLM_PROVIDER: "anthropic",
      FAIL_ON: llmKey,
    })

    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("Anthropic")
    expect(existsSync(envFile())).toBe(false)
    expect(calls()).not.toContain("docker compose up")
  })

  it("rejects missing folders and line breaks in secrets before any call", () => {
    expect(run({ REPO_HOST_PATH: "/does/not/exist" }).status).not.toBe(0)
    expect(run({ LLM_API_KEY: "a\nb" }).status).not.toBe(0)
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

  it("empty logs folder: warns (not an error) that the bot has nothing to read", () => {
    const result = run()

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toMatch(/WARNING: no \*\.log files/)
    expect(result.stdout).toContain("nothing to read")
    expect(readFileSync(envFile(), "utf8")).not.toContain("LOG_FILE")
  })

  it("logs folder with *.log files: prints the count and the first 5 names, ignoring other entries", () => {
    const logs = join(directory, "logs")

    for (const name of ["a", "b", "c", "d", "e", "f", "g"]) {
      writeFileSync(join(logs, `${name}-out.log`), "x\n")
    }
    writeFileSync(join(logs, "notes.txt"), "x")
    mkdirSync(join(logs, "dir.log"))
    const result = run()

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain("Found 7 log file(s)")
    expect(result.stdout).toContain("a-out.log")
    expect(result.stdout).toContain("e-out.log")
    expect(result.stdout).not.toContain("f-out.log")
    expect(result.stdout).not.toContain("WARNING")
  })

  describe("default logs folder (~/.pm2/logs)", () => {
    const withoutLogs = { LOGS_HOST_DIR: "" }

    it("is used when LOGS_HOST_DIR is unset and the folder exists, and says so", () => {
      mkdirSync(join(directory, ".pm2", "logs"), { recursive: true })
      const result = run(withoutLogs)

      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).toContain(
        `Using logs folder: ${join(directory, ".pm2", "logs")}`,
      )
      expect(readFileSync(envFile(), "utf8")).toContain(
        `LOGS_HOST_DIR=${join(directory, ".pm2", "logs")}`,
      )
    })

    it("an explicit LOGS_HOST_DIR overrides it", () => {
      mkdirSync(join(directory, ".pm2", "logs"), { recursive: true })
      const result = run()

      expect(result.status, result.stderr).toBe(0)
      expect(result.stdout).toContain(
        `Using logs folder: ${join(directory, "logs")}`,
      )
    })

    it("without the default folder, non-interactive mode fails naming LOGS_HOST_DIR and creates nothing", () => {
      const result = run(withoutLogs)

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("LOGS_HOST_DIR")
      expect(existsSync(join(directory, ".pm2"))).toBe(false)
      expect(existsSync(envFile())).toBe(false)
    })
  })

  describe("draft, resume and ownership", () => {
    it(".gitignore ignores .env.draft", () => {
      expect(
        readFileSync(resolve(process.cwd(), ".gitignore"), "utf8").split("\n"),
      ).toContain(".env.draft")
    })

    it("a failed LLM key keeps a 0600 draft (token included, never printed); the next run does not ask for the token again and deletes the draft", () => {
      const failed = run({ FAIL_ON: llmKey })

      expect(failed.status).not.toBe(0)
      expect(existsSync(envFile())).toBe(false)
      expect((statSync(draftFile()).mode & 0o777).toString(8)).toBe("600")
      const draft = readFileSync(draftFile(), "utf8")
      expect(draft).toContain(`TELEGRAM_BOT_TOKEN=${telegramToken}`)
      expect(draft).not.toContain("LLM_API_KEY")
      expect(failed.stdout + failed.stderr).not.toContain(telegramToken)
      expect(failed.stderr).toContain("Progress saved in .env.draft")

      const resumed = run({ TELEGRAM_BOT_TOKEN: "", LLM_API_KEY: "sk-fixed" })

      expect(resumed.status, resumed.stderr).toBe(0)
      expect(resumed.stdout).toContain("Resuming: found saved answers")
      expect(resumed.stdout).toContain("Telegram token (...saw0)")
      expect(resumed.stdout).not.toContain(telegramToken)
      expect(existsSync(draftFile())).toBe(false)
      expect(readFileSync(envFile(), "utf8")).toContain("LLM_API_KEY=sk-fixed")
    })

    it("a draft value that now fails validation aborts naming it and is dropped from the draft", () => {
      expect(run({ FAIL_ON: llmKey }).status).not.toBe(0)
      const result = run({ TELEGRAM_BOT_TOKEN: "", FAIL_ON: telegramToken })

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("Telegram")
      expect(readFileSync(draftFile(), "utf8")).not.toContain("TELEGRAM")
    })

    it("a successful run leaves no draft and no temp files", () => {
      expect(run().status).toBe(0)
      expect(existsSync(draftFile())).toBe(false)
      expect(
        execFileSync("bash", ["-c", "ls -A"], {
          cwd: project,
          encoding: "utf8",
        })
          .split("\n")
          .filter(Boolean)
          .sort(),
      ).toEqual([".env", "install.sh"])
    })

    it("does not print the banner non-interactively", () => {
      const result = run()

      expect(result.stdout).not.toContain("your on-call engineer")
      expect(result.stdout).toContain("[1/6] Telegram bot")
      expect(result.stdout).not.toContain("\u001b[")
    })

    it("when run through sudo, hands .env and the draft to SUDO_USER", () => {
      writeFileSync(
        join(bin, "chown"),
        `#!/usr/bin/env bash\necho "chown $*" >> "${log}"\n`,
      )
      chmodSync(join(bin, "chown"), 0o755)
      run({ FAIL_ON: llmKey, SUDO_USER: "alice" })
      expect(calls()).toMatch(/chown alice \.env\.draft\./)
      expect(run({ SUDO_USER: "alice" }).status).toBe(0)
      expect(calls()).toMatch(/chown alice \.env\.[A-Za-z0-9]{6}/)
    })

    it.skipIf(process.getuid?.() === 0)(
      "an unreadable .env fails with the owner and the chown hint",
      () => {
        writeFileSync(envFile(), "LLM_MODEL=x\n")
        chmodSync(envFile(), 0o000)
        const result = run()

        expect(result.status).not.toBe(0)
        expect(result.stderr).toContain("sudo chown")
        expect(calls()).toBe("")
      },
    )

    it("docker permission denied: keeps .env, prints the docker group hint, and the next run reuses .env", () => {
      writeFileSync(
        join(bin, "docker"),
        `#!/usr/bin/env bash\necho "docker $*" >> "${log}"\nif [ "$1 $2" = "compose up" ] && [ ! -f "${directory}/dockerok" ]; then\n  echo "permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock" >&2\n  exit 1\nfi\n[ "$1 $2" = "compose exec" ] && echo "CODE abc123def4"\nexit 0\n`,
      )
      const result = run()

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("usermod -aG docker")
      expect(existsSync(envFile())).toBe(true)
      expect(existsSync(draftFile())).toBe(false)

      writeFileSync(join(directory, "dockerok"), "")
      const again = run({
        TELEGRAM_BOT_TOKEN: "",
        LLM_PROVIDER: "",
        LLM_API_KEY: "",
        LLM_MODEL: "",
        LLM_INPUT_PRICE_PER_MTOK_USD: "",
        LLM_OUTPUT_PRICE_PER_MTOK_USD: "",
        REPO_HOST_PATH: "",
        LOGS_HOST_DIR: "",
      })

      expect(again.status, again.stderr).toBe(0)
      expect(again.stdout).toContain("reusing the saved configuration")
      expect(again.stdout).toContain("/start abc123def4")
    })
  })

  describe("local mode (--no-docker)", () => {
    it("never calls docker, writes .env 0600 and prints the local next steps", () => {
      fakeLocalTools()
      const result = run({}, ["--no-docker"])

      expect(result.status, result.stderr).toBe(0)
      expect(calls()).not.toContain("docker")
      expect((statSync(envFile()).mode & 0o777).toString(8)).toBe("600")
      expect(result.stdout).toContain("NO isolation")
      expect(result.stdout).toContain("./scripts/run-local.sh")
      expect(existsSync(draftFile())).toBe(false)
    })

    it("INSTALL_MODE=local works like the flag, and works without docker installed", () => {
      fakeLocalTools()
      rmSync(join(bin, "docker"))
      const result = run({
        INSTALL_MODE: "local",
        PATH: limitedPath(),
      })

      expect(result.status, result.stderr).toBe(0)
      expect(readFileSync(envFile(), "utf8")).toContain("LLM_PROVIDER=openai")
    })

    it("old Node: fails with the nvm hint before asking or calling anything", () => {
      fakeLocalTools("v20.11.0")
      const result = run({}, ["--no-docker"])

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("nvm use 26")
      expect(calls()).toBe("")
    })

    it("missing pnpm: fails naming pnpm", () => {
      fakeLocalTools()
      rmSync(join(bin, "pnpm"))
      const result = run({ PATH: limitedPath() }, ["--no-docker"])

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("pnpm")
    })

    it("Docker stays the default and missing docker names the flag", () => {
      expect(run().status).toBe(0)
      expect(calls()).toContain("docker compose up")
      rmSync(join(bin, "docker"))
      const result = run({ PATH: limitedPath() })

      expect(result.status).not.toBe(0)
      expect(result.stderr).toContain("--no-docker")
    })

    it("rejects an unknown option and an invalid INSTALL_MODE", () => {
      expect(run({}, ["--bogus"]).status).not.toBe(0)
      expect(run({ INSTALL_MODE: "vm" }).status).not.toBe(0)
    })
  })

  describe("helpers (sourced)", () => {
    it("select_menu falls back to a numbered prompt when stdin is not a terminal", () => {
      const result = helper(
        'select_menu "Pick" alpha beta gamma\necho "$MENU_INDEX:$MENU_CHOICE"',
        "2\n",
      )

      expect(result.stdout.trim()).toBe("1:beta")
      expect(result.stderr).toContain("1) alpha")
    })

    it("select_menu: empty answer picks the first, junk three times fails", () => {
      expect(
        helper(
          'select_menu "Pick" alpha beta\necho "$MENU_CHOICE"',
          "\n",
        ).stdout.trim(),
      ).toBe("alpha")
      expect(helper('select_menu "Pick" a b', "x\n9\nz\n").status).not.toBe(0)
    })

    it("v_price accepts positive numbers only", () => {
      const check = (value: string) =>
        helper(`V[LLM_INPUT_PRICE_PER_MTOK_USD]='${value}'; v_price_in`).status
      expect(check("2.5")).toBe(0)
      expect(check("0")).not.toBe(0)
      expect(check("abc")).not.toBe(0)
    })

    it("label shows only the last 4 characters of a secret", () => {
      const result = helper(
        "V[LLM_API_KEY]=sk-super-secret-1234; label LLM_API_KEY",
      )

      expect(result.stdout.trim()).toBe("LLM key (...1234)")
    })
  })

  const python = spawnSync("python3", ["-c", "import pty"]).status === 0

  it.skipIf(!python)(
    "interactive pty smoke test: arrow-key menu, banner, prices, ends with .env 0600 and the pairing code",
    () => {
      const driver = `
import os, pty, select, sys, time, signal, json
a = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.chdir(a["cwd"])
    os.execvpe("bash", ["bash", "./install.sh"], a["env"])
buf = b""; pos = 0; i = 0; t = time.time()
steps = a["steps"]
while time.time() - t < 20:
    r, _, _ = select.select([fd], [], [], 0.3)
    if r:
        try: d = os.read(fd, 4096)
        except OSError: break
        if not d: break
        buf += d
    elif i < len(steps) and buf.find(steps[i][0].encode(), pos) >= 0:
        os.write(fd, steps[i][1].encode()); pos = len(buf); i += 1
try: os.kill(pid, signal.SIGKILL)
except Exception: pass
_, st = os.waitpid(pid, 0)
sys.stdout.write(json.dumps({"out": buf.decode(errors="replace"), "rc": os.WEXITSTATUS(st) if os.WIFEXITED(st) else -1}))
`
      const steps = [
        ["How do you want to run it", "\r"],
        ["Telegram bot token", `${telegramToken}\r`],
        ["Anthropic", "\u001b[B"],
        ["Anthropic", "\r"],
        ["API key", `${llmKey}\r`],
        ["Other (type it)", "\r"],
        ["Path of your project", `${join(directory, "repo")}\r`],
        ["Path of the logs folder", `${join(directory, "logs")}\r`],
        ["Skip for now", "j"],
        ["Skip for now", "\r"],
      ]
      const result = spawnSync(
        "python3",
        [
          "-I",
          "-c",
          driver,
          JSON.stringify({
            cwd: project,
            steps,
            env: {
              PATH: `${bin}:${process.env.PATH}`,
              HOME: directory,
              TERM: "xterm",
              LANG: "C.UTF-8",
              FAIL_ON: "",
            },
          }),
        ],
        { encoding: "utf8" },
      )
      const { out, rc } = JSON.parse(result.stdout) as {
        out: string
        rc: number
      }

      expect(rc, out).toBe(0)
      expect(out).toContain("your on-call engineer, in Telegram")
      expect(out).toContain("LLM provider: Anthropic")
      expect(out).toContain("/start abc123def4")
      expect(out).not.toContain(llmKey)
      expect(out).toContain("\u001b[?25h")
      expect((statSync(envFile()).mode & 0o777).toString(8)).toBe("600")
      expect(readFileSync(envFile(), "utf8")).toContain(
        "LLM_PROVIDER=anthropic",
      )
      expect(calls()).toContain("api.anthropic.com/v1/models")
    },
  )

  it("bash -n: valid syntax", () => {
    execFileSync("bash", ["-n", join(project, "install.sh")])
  })
})
