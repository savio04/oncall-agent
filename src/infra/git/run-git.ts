import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

// Flags on EVERY git call: the clone is agent-controlled, so nothing in it may become code execution.
const safeFlags = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.sshCommand=/bin/false",
  "-c",
  "core.attributesFile=/dev/null",
  "-c",
  "protocol.ext.allow=never",
]

// Lean environment: does not inherit the host's (GITHUB_TOKEN etc.) nor global/system configs.
const gitEnvironment = {
  PATH: "/usr/bin:/bin",
  HOME: "/nonexistent",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
}

/**
 * Runs git without a shell, with hardening flags and a minimal environment.
 * Returns stdout. `extraEnv` applies only to this child process.
 */
export async function runGit(
  cwd: string,
  args: string[],
  extraEnv: Record<string, string> = {},
): Promise<string> {
  const { stdout } = await execFileAsync("git", [...safeFlags, ...args], {
    cwd,
    env: { ...gitEnvironment, ...extraEnv },
    maxBuffer: 256 * 1024 * 1024,
  })

  return stdout
}
