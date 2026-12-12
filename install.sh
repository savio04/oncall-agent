#!/usr/bin/env bash
# Installs oncall-agent: validates the credentials, writes .env (0600), starts compose and prints the pairing code.
# Idempotent: running it again reuses .env, revalidates the credentials and leaves an already paired owner alone.
# For unattended use, export the variables first (TELEGRAM_BOT_TOKEN, ANTHROPIC_API_KEY, REPO_HOST_PATH, LOGS_HOST_DIR...).
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE=".env"
fail() { echo "Error: $*" >&2; exit 1; }
command -v docker >/dev/null || fail "Docker is not installed."
command -v curl >/dev/null || fail "curl is not installed."

# read the existing .env without executing it (KEY=value lines only)
declare -A V=()
if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r k v; do
    [[ "$k" =~ ^[A-Z_][A-Z0-9_]*$ ]] && V[$k]="$v"
  done < "$ENV_FILE"
fi
# variables exported in the environment take priority over .env
for k in TELEGRAM_BOT_TOKEN ANTHROPIC_API_KEY REPO_HOST_PATH LOGS_HOST_DIR LOG_FILE GITHUB_TOKEN GITHUB_REPO GITHUB_BASE_BRANCH DEPLOY_WORKFLOW; do
  [[ -n "${!k:-}" ]] && V[$k]="${!k}"
done

ask() { # ask KEY "question" [secret] [default] [optional]
  local k="$1" msg="$2" secret="${3:-}" default="${4:-}" optional="${5:-}" r=""
  [[ -n "${V[$k]:-}" ]] && return 0
  if [[ ! -t 0 ]]; then
    [[ -n "$default" ]] && { V[$k]="$default"; return 0; }
    [[ -n "$optional" ]] && return 0
    fail "$k is missing (set the environment variable or run in a terminal)."
  fi
  if [[ -n "$secret" ]]; then read -r -s -p "$msg: " r; echo; else read -r -p "$msg${default:+ [$default]}: " r; fi
  r="${r:-$default}"
  [[ -z "$r" && -z "$optional" ]] && fail "$k is required."
  [[ -n "$r" ]] && V[$k]="$r"
  return 0
}

ask TELEGRAM_BOT_TOKEN "Telegram bot token (from @BotFather)" secret
ask ANTHROPIC_API_KEY "Anthropic API key" secret
ask REPO_HOST_PATH "Path of your project's repository on this server"
ask LOGS_HOST_DIR "Folder with your application logs"
ask GITHUB_REPO "GitHub repository (owner/name) to open PRs [Enter to skip]" "" "" optional
[[ -n "${V[GITHUB_REPO]:-}" ]] && ask GITHUB_TOKEN "GitHub token (fine-grained, this repository only)" secret

for k in TELEGRAM_BOT_TOKEN ANTHROPIC_API_KEY GITHUB_TOKEN GITHUB_REPO GITHUB_BASE_BRANCH DEPLOY_WORKFLOW REPO_HOST_PATH LOGS_HOST_DIR LOG_FILE; do
  [[ "${V[$k]:-}" == *$'\n'* ]] && fail "$k contains a line break."
done
[[ -d "${V[REPO_HOST_PATH]}" ]] || fail "REPO_HOST_PATH is not a folder: ${V[REPO_HOST_PATH]}"
[[ -d "${V[LOGS_HOST_DIR]}" ]] || fail "LOGS_HOST_DIR is not a folder: ${V[LOGS_HOST_DIR]}"

# Call with the credential read from stdin (--config -): the secret never shows up in argv (nor in `ps`).
call() { curl -sS --max-time 20 --config - -o /dev/null -w '%{http_code}'; }

echo "Validating credentials..."
code=$(printf 'url = "https://api.telegram.org/bot%s/getMe"\n' "${V[TELEGRAM_BOT_TOKEN]}" | call) || code=000
[[ "$code" == 200 ]] || fail "the Telegram token was refused (HTTP $code). Nothing was written."
code=$(printf 'url = "https://api.anthropic.com/v1/models"\nheader = "x-api-key: %s"\nheader = "anthropic-version: 2023-06-01"\n' "${V[ANTHROPIC_API_KEY]}" | call) || code=000
[[ "$code" == 200 ]] || fail "the Anthropic key was refused (HTTP $code). Nothing was written."
if [[ -n "${V[GITHUB_TOKEN]:-}" && -n "${V[GITHUB_REPO]:-}" ]]; then
  code=$(printf 'url = "https://api.github.com/repos/%s"\nheader = "Authorization: Bearer %s"\n' "${V[GITHUB_REPO]}" "${V[GITHUB_TOKEN]}" | call) || code=000
  [[ "$code" == 200 ]] || fail "the GitHub token cannot reach ${V[GITHUB_REPO]} (HTTP $code). Nothing was written."
fi

# Write only after everything is validated, with 0600 from creation.
tmp=$(umask 077; mktemp ".env.XXXXXX")
for k in TELEGRAM_BOT_TOKEN ANTHROPIC_API_KEY REPO_HOST_PATH LOGS_HOST_DIR LOG_FILE GITHUB_TOKEN GITHUB_REPO GITHUB_BASE_BRANCH DEPLOY_WORKFLOW \
         MAX_BUDGET_PER_REQUEST_USD MAX_BUDGET_PER_DAY_USD TEST_COMMAND CLAUDE_MODEL; do
  [[ -n "${V[$k]:-}" ]] && printf '%s=%s\n' "$k" "${V[$k]}" >> "$tmp"
done
chmod 600 "$tmp"
mv "$tmp" "$ENV_FILE"

echo "Starting oncall-agent..."
docker compose up -d --build --wait

out=$(docker compose exec -T bot node dist/main/pair.js)
echo
# The pair CLI prints "ALREADY_PAIRED" or "CODE <code>" (older builds: "JA_PAREADO" / "CODIGO <code>").
if [[ "$out" == ALREADY_PAIRED* || "$out" == JA_PAREADO* ]]; then
  echo "Done. oncall-agent already has an owner: pairing is unchanged."
else
  code="${out#CODE }"; code="${code#CODIGO }"
  echo "Done! In Telegram, open a private chat with your bot and send:"
  echo
  echo "    /start $code"
  echo
  echo "The code works once. Only whoever uses it becomes the owner; everyone else is ignored."
fi
