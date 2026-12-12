// pm2 example for running oncall-agent WITHOUT Docker (see "Sem Docker" / "Without Docker" in the README).
// Usage (from the repository root, after ./install.sh --no-docker and `pnpm install && pnpm build`):
//   pm2 start docs/deploy/ecosystem.config.js && pm2 save && pm2 startup
//   DATA_DIR="$PWD/data" node dist/main/pair.js      # prints the pairing code (once, before the first /start)
//
// Default: ONE app (about 95 MB) running dist/main/all.js, which holds every role in one process.
// ONCALL_SEPARATE=1 pm2 start docs/deploy/ecosystem.config.js  ->  three apps (about 250 MB), each with ONLY the
// variables it needs (the same separation as docker-compose.yaml), read from the .env that install.sh wrote. Caveat: pm2 also passes along the environment of the shell that started
// the pm2 daemon, so start it from a shell that does not export secrets (systemd units give a clean environment).
const fs = require("node:fs")
const path = require("node:path")

const root = path.resolve(__dirname, "../..")
const file = {}
for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split("\n")) {
  const match = /^([A-Z_][A-Z0-9_]*)=(.*?)(\s+#.*)?$/.exec(line.trim())
  if (match && match[2] !== "") file[match[1]] = match[2]
}

const dataDir = file.DATA_DIR || path.join(root, "data")
const workspaces = file.WORKSPACES_DIR || path.join(dataDir, "workspaces")
const workerData = file.WORKER_DATA_DIR || path.join(dataDir, "worker")
const logsMcpPort = file.LOGS_MCP_PORT || "8081"
const workerPort = file.WORKER_PORT || "8080"
fs.mkdirSync(workspaces, { recursive: true })
fs.mkdirSync(workerData, { recursive: true })

// keep only the listed names that have a value
const pick = (names, extra = {}) => {
  const env = { ...extra }
  for (const name of names) if (file[name] !== undefined) env[name] = file[name]
  return env
}
const app = (name, script, env) => ({
  name,
  script,
  cwd: root,
  node_args: "--max-semi-space-size=1", // small young generation: about 10 MB less per process
  env,
  autorestart: true,
  max_restarts: 10,
})

const single = [
  app(
    "oncall-agent",
    "dist/main/all.js",
    pick(Object.keys(file).filter((name) => !name.endsWith("_HOST_DIR")), {
      DATA_DIR: dataDir,
      WORKER_DATA_DIR: workerData,
      WORKSPACES_DIR: workspaces,
      REPO_PATH: file.REPO_HOST_PATH,
      LOGS_DIR: file.LOGS_HOST_DIR, // the folder whose *.log files become log sources
    }),
  ),
]

const separate = [
    app(
      "oncall-logs-mcp",
      "dist/main/logs-mcp.js",
      {
        LOGS_MCP_PORT: logsMcpPort,
        LOGS_DIR: file.LOGS_HOST_DIR, // required: the folder whose *.log files become log sources
      },
    ),
    app(
      "oncall-worker",
      "dist/main/worker.js",
      pick(
        [
          "LLM_PROVIDER",
          "LLM_API_KEY",
          "LLM_MODEL",
          "LLM_INPUT_PRICE_PER_MTOK_USD",
          "LLM_OUTPUT_PRICE_PER_MTOK_USD",
          "LLM_BASE_URL",
          "REQUEST_TIMEOUT_MS",
          "MAX_BUDGET_PER_REQUEST_USD",
          "TEST_COMMAND",
        ],
        {
          WORKER_DATA_DIR: workerData,
          REPO_PATH: file.REPO_HOST_PATH,
          WORKSPACES_DIR: workspaces,
          LOGS_MCP_URL: `http://127.0.0.1:${logsMcpPort}/mcp`,
          WORKER_PORT: workerPort,
        },
      ),
    ),
    app(
      "oncall-bot",
      "dist/main/bot.js",
      pick(
        [
          "TELEGRAM_BOT_TOKEN",
          "GITHUB_TOKEN",
          "GITHUB_REPO",
          "GITHUB_BASE_BRANCH",
          "DEPLOY_WORKFLOW",
          "MAX_BUDGET_PER_REQUEST_USD",
          "MAX_BUDGET_PER_DAY_USD",
        ],
        {
          DATA_DIR: dataDir,
          WORKER_URL: `http://127.0.0.1:${workerPort}`,
          REPO_PATH: file.REPO_HOST_PATH,
          WORKSPACES_DIR: workspaces,
        },
      ),
    ),
]

module.exports = { apps: process.env.ONCALL_SEPARATE ? separate : single }
