import { spawn } from "node:child_process"
import { z } from "zod"

import { defineTool, maxTestOutputBytes, Tool } from "./tool"

export interface RunTestsOptions {
  /** Program + arguments, already validated (see `parseTestCommand`). */
  command: string[]
  timeoutMs?: number
}

/**
 * Runs exactly the configured test command in the clone: no shell, no
 * arguments from the model, a minimal environment (the LLM key is NOT passed),
 * output truncated to its tail.
 */
export function createRunTestsTool({
  command,
  timeoutMs = 300_000,
}: RunTestsOptions): Tool {
  return defineTool({
    name: "run_tests",
    description:
      "Runs the project's test command in the repository clone and returns its exit code and output (tail). Takes no arguments.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    schema: z.object({}).passthrough(),
    run: (_args, { root, signal }) =>
      new Promise<string>((resolve) => {
        const child = spawn(command[0]!, command.slice(1), {
          cwd: root,
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
            HOME: process.env.HOME ?? "/tmp",
            CI: "1",
          },
          signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        })
        let output = ""
        const collect = (chunk: Buffer) => {
          output = (output + chunk.toString("utf8")).slice(
            -maxTestOutputBytes * 2,
          )
        }
        const tail = () => output.slice(-maxTestOutputBytes)

        child.stdout.on("data", collect)
        child.stderr.on("data", collect)
        child.on("error", (error) =>
          resolve(
            `Test command did not complete (${(error as NodeJS.ErrnoException).code ?? error.name}).\n${tail()}`,
          ),
        )
        child.on("close", (code) =>
          resolve(`exit code ${code ?? "none"}\n${tail()}`),
        )
      }),
  })
}
