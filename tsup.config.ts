import type { Options } from "tsup"

export const tsup: Options = {
  entry: {
    "main/bot": "src/infra/main/bot.ts",
    "main/worker": "src/infra/main/worker.ts",
    "main/logs-mcp": "src/infra/main/logs-mcp.ts",
    "main/pair": "src/infra/main/pair.ts",
    "main/all": "src/infra/main/all.ts",
  },
  platform: "node",
  target: "node26",
  format: ["cjs"],
  splitting: false,
  sourcemap: false,
  clean: true,
}
