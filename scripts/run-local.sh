#!/usr/bin/env bash
# Runs oncall-agent directly on this machine, without Docker. Reads .env (same variables as Docker).
# Default: ONE process (about 95 MB). Pass --separate for three processes (about 250 MB), which
# gives each role only its own variables. Either way it is NOT isolated: everything runs as your
# user. Use a throwaway repository and a restricted GitHub token while testing.
set -euo pipefail
cd "$(dirname "$0")/.."

SEPARATE=0
case "${1:-}" in
  "") ;;
  --separate) SEPARATE=1 ;;
  *) echo "Usage: $0 [--separate]" >&2; exit 2 ;;
esac
# small young generation: saves about 10 MB per process, no visible cost for this workload
NODE_FLAGS=(--max-semi-space-size=1)

[[ -f .env ]] || { echo "Error: .env not found (copy .env.example and fill it)." >&2; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 26 ? 0 : 1)' \
  || { echo "Error: Node >= 26 required (nvm use 26)." >&2; exit 1; }

set -a; source .env; set +a
: "${TELEGRAM_BOT_TOKEN:?set TELEGRAM_BOT_TOKEN in .env}"
: "${LLM_PROVIDER:?set LLM_PROVIDER in .env (openai or anthropic)}"
: "${LLM_API_KEY:?set LLM_API_KEY in .env}"
: "${LLM_MODEL:?set LLM_MODEL in .env}"
: "${LLM_INPUT_PRICE_PER_MTOK_USD:?set LLM_INPUT_PRICE_PER_MTOK_USD in .env}"
: "${LLM_OUTPUT_PRICE_PER_MTOK_USD:?set LLM_OUTPUT_PRICE_PER_MTOK_USD in .env}"
: "${REPO_HOST_PATH:?set REPO_HOST_PATH in .env}"
# default: pm2's log folder, when it exists
[[ -z "${LOGS_HOST_DIR:-}" && -d "$HOME/.pm2/logs" ]] && LOGS_HOST_DIR="$HOME/.pm2/logs"
: "${LOGS_HOST_DIR:?set LOGS_HOST_DIR in .env}"
echo "Using logs folder: $LOGS_HOST_DIR"

export DATA_DIR="${DATA_DIR:-$PWD/data}"
export REPO_PATH="$REPO_HOST_PATH"
export WORKSPACES_DIR="${WORKSPACES_DIR:-$DATA_DIR/workspaces}"
export WORKER_URL="http://127.0.0.1:${WORKER_PORT:-8080}"
export LOGS_MCP_URL="http://127.0.0.1:${LOGS_MCP_PORT:-8081}/mcp"
export LOGS_DIR="$LOGS_HOST_DIR"
export WORKER_DATA_DIR="${WORKER_DATA_DIR:-$PWD/data/worker}"
mkdir -p "$WORKSPACES_DIR" "$WORKER_DATA_DIR"

[[ -d node_modules ]] || pnpm install --frozen-lockfile
pnpm build >/dev/null

if [[ "$SEPARATE" == 0 ]]; then
  # pairing code (prints nothing new once an owner exists)
  out=$(node dist/main/pair.js)
  if [[ "$out" == ALREADY_PAIRED* ]]; then echo "Owner already paired."; else echo "In Telegram (private chat with your bot) send: /start ${out#CODE }"; fi
  # the worker and logs-mcp listen on 127.0.0.1 only in this mode
  exec node "${NODE_FLAGS[@]}" dist/main/all.js
fi

pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT INT TERM

# each process only receives what it needs, as in docker-compose.yaml
env -i PATH="$PATH" HOME="$HOME" BIND_HOST=127.0.0.1 LOGS_MCP_PORT="${LOGS_MCP_PORT:-8081}" LOGS_DIR="$LOGS_DIR" \
  node "${NODE_FLAGS[@]}" dist/main/logs-mcp.js & pids+=($!)
env -i PATH="$PATH" HOME="$HOME" BIND_HOST=127.0.0.1 LLM_PROVIDER="$LLM_PROVIDER" LLM_API_KEY="$LLM_API_KEY" \
  LLM_MODEL="$LLM_MODEL" LLM_INPUT_PRICE_PER_MTOK_USD="$LLM_INPUT_PRICE_PER_MTOK_USD" \
  LLM_OUTPUT_PRICE_PER_MTOK_USD="$LLM_OUTPUT_PRICE_PER_MTOK_USD" LLM_BASE_URL="${LLM_BASE_URL:-}" \
  WORKER_DATA_DIR="$WORKER_DATA_DIR" REPO_PATH="$REPO_PATH" \
  WORKSPACES_DIR="$WORKSPACES_DIR" REQUEST_TIMEOUT_MS="${REQUEST_TIMEOUT_MS:-300000}" LOGS_MCP_URL="$LOGS_MCP_URL" WORKER_PORT="${WORKER_PORT:-8080}" \
  MAX_BUDGET_PER_REQUEST_USD="${MAX_BUDGET_PER_REQUEST_USD:-0.5}" TEST_COMMAND="${TEST_COMMAND:-}" \
  node "${NODE_FLAGS[@]}" dist/main/worker.js & pids+=($!)

for port in "${LOGS_MCP_PORT:-8081}" "${WORKER_PORT:-8080}"; do
  for _ in $(seq 30); do curl -fs "http://127.0.0.1:$port/healthz" >/dev/null && break; sleep 0.5; done
done

# pairing code (prints nothing new once an owner exists)
out=$(node dist/main/pair.js)
if [[ "$out" == ALREADY_PAIRED* ]]; then echo "Owner already paired."; else echo "In Telegram (private chat with your bot) send: /start ${out#CODE }"; fi

env -i PATH="$PATH" HOME="$HOME" TELEGRAM_BOT_TOKEN="$TELEGRAM_BOT_TOKEN" DATA_DIR="$DATA_DIR" \
  WORKER_URL="$WORKER_URL" REPO_PATH="$REPO_PATH" WORKSPACES_DIR="$WORKSPACES_DIR" \
  GITHUB_TOKEN="${GITHUB_TOKEN:-}" GITHUB_REPO="${GITHUB_REPO:-}" GITHUB_BASE_BRANCH="${GITHUB_BASE_BRANCH:-}" \
  DEPLOY_WORKFLOW="${DEPLOY_WORKFLOW:-}" \
  MAX_BUDGET_PER_REQUEST_USD="${MAX_BUDGET_PER_REQUEST_USD:-0.5}" MAX_BUDGET_PER_DAY_USD="${MAX_BUDGET_PER_DAY_USD:-5}" \
  node "${NODE_FLAGS[@]}" dist/main/bot.js
