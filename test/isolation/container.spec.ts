// Real isolation, inside the containers (container isolation). Needs Docker with socket access:
// without it the tests are SKIPPED (shown as skipped), never a false pass.
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const hasDocker =
  spawnSync("docker", ["info"], { stdio: "ignore" }).status === 0
const root = process.cwd()
const hostSecret = "HOST_SECRET_123"
const targets = ["worker", "bot", "logs-mcp"]
let repository: string

/** Runs a command inside the image with the same locks as compose (non-root, :ro, no capabilities). */
function inside(target: string, command: string) {
  const result = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--read-only",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges:true",
      "--tmpfs",
      "/tmp",
      "-v",
      `${repository}:/repo:ro`,
      "--entrypoint",
      "sh",
      `oncall-agent-test-${target}`,
      "-c",
      command,
    ],
    { encoding: "utf8", env: { ...process.env, [hostSecret]: "1" } },
  )

  return {
    status: result.status,
    out: (result.stdout ?? "") + (result.stderr ?? ""),
  }
}

describe.skipIf(!hasDocker)("containers (need Docker)", () => {
  beforeAll(() => {
    repository = mkdtempSync(join(tmpdir(), "oncall-agent-iso-"))

    for (const target of targets) {
      execFileSync(
        "docker",
        [
          "build",
          "-q",
          "-f",
          "docker/Dockerfile",
          "--target",
          target,
          "-t",
          `oncall-agent-test-${target}`,
          ".",
        ],
        { cwd: root },
      )
    }
  }, 600_000)

  afterAll(() => rmSync(repository, { recursive: true, force: true }))

  it("runs without root", () => {
    for (const target of targets) {
      expect(inside(target, "id -u").out.trim()).not.toBe("0")
    }
  })

  it("fails to write to the :ro repository and to the rest of the filesystem", () => {
    expect(inside("worker", "touch /repo/x").status).not.toBe(0)
    expect(inside("worker", "touch /app/x").status).not.toBe(0)
    expect(inside("worker", "touch /tmp/x").status).toBe(0) // only the tmpfs is writable
  })

  it("does not inherit host variables (only what compose passes)", () => {
    expect(inside("worker", "env").out).not.toContain(hostSecret)
  })

  it("gives the worker no GitHub/Telegram token and no git to publish", () => {
    expect(inside("worker", "env").out).not.toMatch(/GITHUB|TELEGRAM/)
    expect(inside("worker", "command -v git").status).not.toBe(0)
  })

  it("gives logs-mcp no secret", () => {
    expect(inside("logs-mcp", "env").out).not.toMatch(
      /KEY|TOKEN|SECRET|PASSWORD/,
    )
  })
})
